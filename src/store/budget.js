// @ts-check
/**
 * LLM budget (blueprint §10 as amended by A3).
 *
 * Aggregate authorization: $5.00 total, spikes included. Per-installation caps
 * are set by the developer; production allowlist is empty by default.
 *
 * Reservation protocol (micro-dollars, integers):
 *  reserve : ONE transaction = budget CAS(version) with spent+reserved+worst ≤ cap
 *            + budget_res/<ulid> created with notExists (state RESERVED)
 *  settle  : ONE transaction = res CAS(state == RESERVED → SETTLED) + budget CAS
 *  sweep   : same as settle with state SWEPT and the worst-case charge
 * Settle and sweep both require state == RESERVED, so exactly one wins; the
 * loser is a no-op. A late response after a sweep never lowers the charge.
 */
import { ulid } from '../domain/ids.js';
import { ImpasseError, TxnConflictError } from './errors.js';

export const BUDGET_KEY = 'install';
export const SWEEP_AFTER_MS = 15 * 60 * 1000;

/**
 * Conservative worst-case cost (A3): input tokens ≤ UTF-8 bytes of the complete
 * serialized request + 1,000 tokens of provider overhead; output ≤ maxOutputTokens.
 * Prices are micro-dollars per token (= dollars per million tokens). They are
 * configuration, confirmed by spike S6 before any call is allowed.
 * @param {{requestBytes:number, maxOutputTokens:number, inMicrosPerToken:number, outMicrosPerToken:number}} p
 */
export function worstCaseMicros({ requestBytes, maxOutputTokens, inMicrosPerToken, outMicrosPerToken }) {
  for (const v of [requestBytes, maxOutputTokens]) if (!Number.isSafeInteger(v) || v < 0) throw new TypeError('bad size');
  if (!(inMicrosPerToken > 0) || !(outMicrosPerToken > 0)) throw new TypeError('bad price');
  const inTok = requestBytes + 1000;
  return Math.ceil(inTok * inMicrosPerToken + maxOutputTokens * outMicrosPerToken);
}

/** @param {any} store @param {{capMicros:number, now:number}} o */
async function loadOrInit(store, { capMicros, now }) {
  const b = await store.get('budget', BUDGET_KEY);
  if (b) return b;
  const init = { version: 1, capMicros, spentMicros: 0, reservedMicros: 0, killed: false, updatedAt: now };
  try {
    await store.transact([{ op: 'set', entity: 'budget', key: BUDGET_KEY, value: init, cond: [{ attr: 'version', op: 'notExists' }] }]);
    return init;
  } catch (err) {
    if (err instanceof TxnConflictError) return store.get('budget', BUDGET_KEY);
    throw err;
  }
}

/**
 * @param {any} store
 * @param {{worstMicros:number, capMicros:number, now:number, purpose:string, enabled:boolean}} o
 * @returns {Promise<{resId:string, worstMicros:number}>}
 */
export async function reserve(store, { worstMicros, capMicros, now, purpose, enabled }) {
  if (!enabled) throw new ImpasseError('LLM_DISABLED', 'AI extraction is off for this site.');
  if (!Number.isSafeInteger(worstMicros) || worstMicros <= 0) throw new TypeError('worstMicros');
  for (let attempt = 0; attempt < 8; attempt++) {
    const b = await loadOrInit(store, { capMicros, now });
    const cap = Math.min(b.capMicros, capMicros); // a lowered configured cap applies immediately
    if (b.killed) throw new ImpasseError('LLM_DISABLED', 'AI extraction was switched off by the budget guard.');
    if (b.spentMicros + b.reservedMicros + worstMicros > cap) throw new ImpasseError('LLM_BUDGET_EXHAUSTED', 'The AI budget for this site is used up.');
    const resId = `res:${ulid(now)}`;
    try {
      await store.transact([
        { op: 'set', entity: 'budget', key: BUDGET_KEY, value: { ...b, reservedMicros: b.reservedMicros + worstMicros, version: b.version + 1, updatedAt: now }, cond: [{ attr: 'version', op: 'equalTo', value: b.version }] },
        { op: 'set', entity: 'budget_res', key: resId, value: { id: resId, state: 'RESERVED', worstMicros, createdAt: now, purpose }, cond: [{ attr: 'state', op: 'notExists' }] },
      ]);
      return { resId, worstMicros };
    } catch (err) {
      if (!(err instanceof TxnConflictError)) throw err;
    }
  }
  throw new ImpasseError('BUSY_RETRY', 'Budget is busy; try again.');
}

/**
 * Settle (response arrived) or sweep (stale). Idempotent.
 * @param {any} store @param {string} resId
 * @param {{actualMicros:number|null, now:number, mode:'SETTLED'|'SWEPT'}} o
 * @returns {Promise<{applied:boolean, chargedMicros?:number, boundViolated?:boolean}>}
 */
export async function settle(store, resId, { actualMicros, now, mode }) {
  for (let attempt = 0; attempt < 8; attempt++) {
    const res = await store.get('budget_res', resId);
    if (!res) throw new ImpasseError('NOT_FOUND', 'Unknown reservation.');
    if (res.state !== 'RESERVED') {
      if (mode === 'SETTLED' && actualMicros !== null && res.state === 'SWEPT' && res.lateActualMicros === undefined) {
        // reporting only; never changes the charge
        try {
          await store.transact([{ op: 'set', entity: 'budget_res', key: resId, value: { ...res, lateActualMicros: actualMicros }, cond: [{ attr: 'state', op: 'equalTo', value: 'SWEPT' }] }]);
        } catch (err) {
          if (!(err instanceof TxnConflictError)) throw err;
        }
      }
      return { applied: false };
    }
    const b = await store.get('budget', BUDGET_KEY);
    const known = mode === 'SETTLED' && actualMicros !== null && Number.isSafeInteger(actualMicros) && actualMicros >= 0;
    const charge = known ? /** @type {number} */ (actualMicros) : res.worstMicros;
    const boundViolated = known && /** @type {number} */ (actualMicros) > res.worstMicros;
    const spent = b.spentMicros + charge;
    try {
      await store.transact([
        { op: 'set', entity: 'budget_res', key: resId, value: { ...res, state: mode, chargedMicros: charge, actualMicros: known ? actualMicros : null, settledAt: now }, cond: [{ attr: 'state', op: 'equalTo', value: 'RESERVED' }] },
        {
          op: 'set',
          entity: 'budget',
          key: BUDGET_KEY,
          value: { ...b, spentMicros: spent, reservedMicros: b.reservedMicros - res.worstMicros, killed: b.killed || boundViolated || spent >= b.capMicros, version: b.version + 1, updatedAt: now },
          cond: [{ attr: 'version', op: 'equalTo', value: b.version }],
        },
      ]);
      return { applied: true, chargedMicros: charge, boundViolated };
    } catch (err) {
      if (!(err instanceof TxnConflictError)) throw err;
    }
  }
  throw new ImpasseError('BUSY_RETRY', 'Budget is busy; try again.');
}

/** Sweep reservations older than 15 minutes. @param {any} store @param {{now:number}} o */
export async function sweepReservations(store, { now }) {
  const rows = await store.query('budget_res', { attr: 'state', equals: 'RESERVED', limit: 200 });
  let swept = 0;
  for (const r of rows) {
    if (r.value.createdAt + SWEEP_AFTER_MS > now) continue;
    const out = await settle(store, r.key, { actualMicros: null, now, mode: 'SWEPT' });
    if (out.applied) swept++;
  }
  return swept;
}
