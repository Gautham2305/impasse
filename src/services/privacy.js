// @ts-check
/**
 * Personal data reporting (Atlassian user privacy guide for Forge apps).
 *
 * Every 7 days the app reports the account IDs it stores. Impasse stores no names,
 * emails or avatars, so an "updated" account needs no refresh beyond a new date. For a
 * "closed" account the ID is erased:
 *  - commitments lose their owner (nobody can approve for them until the source names one);
 *  - open proposals naming the person are withdrawn, their approval requests deleted;
 *  - history keeps its entries with the ID replaced by CLOSED;
 *  - a signed receipt is never edited: its content is removed, its hash and signature stay.
 * Only a hash of a closed ID is kept, so that re-reading Jira does not store it again.
 */
import { hashOf } from '../domain/canonical.js';
import { mutate, detailOp, readHead } from '../store/ledger.js';
import { getMany, BATCH_GET_MAX } from '../store/many.js';
import { TxnConflictError } from '../store/errors.js';

export const PRIVACY_KEY = 'privacy';
export const CLOSED = 'closed-account';
export const CYCLE_MS = 7 * 86_400_000;
const DAY = 86_400_000;
const ERASE_BATCH = 10;

/** Fields that hold one account ID, a list of them, or are keyed by them. */
const ONE = new Set(['accountId', 'ownerId', 'principal', 'proposerId', 'approverId', 'reviewedBy', 'declinedBy', 'acceptedBy', 'actor', 'by']);
const MANY = new Set(['requiredApprovers', 'needs']);
const KEYED = 'approvals';
const NOT_PEOPLE = new Set(['app', 'unknown', 'unidentified', CLOSED]);

/** Entities that can name a person, how each key starts (commitments come from the ledger head), and the attribute that guards a rewrite. */
const HOLDERS = /** @type {const} */ ({
  commitment: { prefix: '', guard: 'rev' },
  scope: { prefix: 'scope:', guard: 'rev' },
  proposal: { prefix: 'prop:', guard: 'stateVersion' },
  approval_req: { prefix: 'apr:', guard: 'state' },
  journal: { prefix: 'jrn:', guard: 'version' },
  audit: { prefix: 'aud:', guard: 'kind' },
  outbox: { prefix: 'wb:', guard: 'ver' },
  receipt: { prefix: 'rcpt:', guard: 'lifecycle' },
});

/** An Atlassian account ID that may be reported (not the app, a placeholder or the bundled sample). @param {unknown} v */
const isPerson = (v) => typeof v === 'string' && /^[A-Za-z0-9:-]{1,128}$/.test(v) && !NOT_PEOPLE.has(v) && !v.startsWith('sample-');

/** Account IDs named anywhere in a record. @param {any} v @param {Set<string>} [out] */
export function accountsIn(v, out = new Set()) {
  if (Array.isArray(v)) for (const x of v) accountsIn(x, out);
  else if (v && typeof v === 'object') {
    for (const [k, x] of Object.entries(v)) {
      if (ONE.has(k) && isPerson(x)) out.add(/** @type {string} */ (x));
      else if (MANY.has(k) && Array.isArray(x)) x.filter(isPerson).forEach((/** @type {string} */ a) => out.add(a));
      else {
        if (k === KEYED && x && typeof x === 'object' && !Array.isArray(x)) Object.keys(x).filter(isPerson).forEach((a) => out.add(a));
        accountsIn(x, out);
      }
    }
  }
  return out;
}

/** The record with every closed ID, as a value or a key, replaced. @param {any} v @param {Set<string>} closed @returns {any} */
export function withoutAccounts(v, closed) {
  if (typeof v === 'string') return closed.has(v) ? CLOSED : v;
  if (Array.isArray(v)) return v.map((x) => withoutAccounts(x, closed));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [closed.has(k) ? CLOSED : k, withoutAccounts(x, closed)]));
  return v;
}

const THROTTLE_WAITS = [10_000, 20_000, 30_000];

/** A read that waits when Forge's per-minute limit is reached, rather than failing the whole report. @template T @param {any} deps @param {() => Promise<T>} read @returns {Promise<T>} */
async function patiently(deps, read) {
  for (const wait of THROTTLE_WAITS) {
    try {
      return await read();
    } catch (err) {
      if (/** @type {any} */ (err)?.code !== 'RATE_LIMIT_EXCEEDED') throw err;
      await (deps.sleep ?? ((/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms))))(wait);
    }
  }
  return read();
}

/** Every record that can name a person, page by page. @param {any} deps */
async function* records(deps) {
  const cids = (await patiently(deps, () => readHead(deps.store))).commitments.map((c) => c.id);
  for (let i = 0; i < cids.length; i += BATCH_GET_MAX) {
    const chunk = cids.slice(i, i + BATCH_GET_MAX);
    const got = await patiently(deps, () => getMany(deps.store, 'commitment', chunk));
    for (const [j, value] of got.entries()) if (value) yield { entity: 'commitment', key: chunk[j], value };
  }
  for (const [entity, def] of Object.entries(HOLDERS)) {
    if (!def.prefix) continue;
    let cursor = /** @type {string|undefined} */ (undefined);
    do {
      const page = await patiently(deps, () => deps.store.list(entity, def.prefix, cursor));
      for (const r of page.rows) yield { entity, key: r.key, value: r.value };
      cursor = page.cursor;
    } while (cursor);
  }
}

/**
 * Every stored account ID, with the records that name each.
 * @param {any} deps {store, sleep?} @returns {Promise<{holders: Map<string, {entity:string, key:string}[]>, oldest: number|null}>}
 */
export async function storedAccounts(deps) {
  /** @type {Map<string, {entity:string, key:string}[]>} */
  const holders = new Map();
  let oldest = /** @type {number|null} */ (null);
  for await (const { entity, key, value } of records(deps)) {
    if (entity === 'journal' && Number.isFinite(value.at)) oldest = Math.min(oldest ?? value.at, value.at);
    for (const a of accountsIn(value)) {
      if (!holders.has(a)) holders.set(a, []);
      /** @type {any[]} */ (holders.get(a)).push({ entity, key });
    }
  }
  return { holders, oldest };
}

const closedHash = (/** @type {string} */ id) => hashOf(id).slice(0, 32);

/** A test for "this account was reported closed", for the sync that re-reads Jira owners. @param {any} store @returns {Promise<(id:any)=>boolean>} */
export async function closedAccounts(store) {
  const closed = new Set((await store.get('settings', PRIVACY_KEY))?.closed ?? []);
  return (id) => closed.size > 0 && typeof id === 'string' && closed.has(closedHash(id));
}

/** @param {any} store @param {(cur:any)=>any} next */
async function saveState(store, next) {
  for (let i = 0; i < 5; i++) {
    const cur = await store.get('settings', PRIVACY_KEY);
    const value = { closed: [], ...cur, ...next(cur), version: (cur?.version ?? 0) + 1 };
    try {
      await store.transact([{ op: 'set', entity: 'settings', key: PRIVACY_KEY, value, cond: cur ? [{ attr: 'version', op: 'equalTo', value: cur.version }] : [{ attr: 'version', op: 'notExists' }] }]);
      return;
    } catch (err) {
      if (!(err instanceof TxnConflictError)) throw err;
    }
  }
  throw new TxnConflictError('privacy state is busy');
}

/** The job to queue when a report is due; one key per day, so a report that failed for good is tried again the next day. @param {any} store @param {number} now */
export async function reportDue(store, now) {
  const st = await store.get('settings', PRIVACY_KEY);
  return now >= (st?.nextAt ?? 0) ? `privacy:${Math.floor(now / DAY)}` : null;
}

const CLOSABLE = new Set(['PENDING_APPROVAL', 'READY', 'CONFLICTED']);

/** What is left of a receipt that named a closed account: enough to say so to those who could see it. @param {any} rec @param {number} now */
export const erasedReceipt = (rec, now) => ({
  id: rec.id, scopeId: rec.scopeId, seq: rec.seq, lifecycle: 'ERASED',
  contentHash: rec.contentHash, alg: rec.alg, kid: rec.kid, signature: rec.signature,
  cids: rec.body.commitments.map((/** @type {any} */ c) => c.id), issuedAt: rec.body.issuedAt, erasedAt: now,
  supersededBy: rec.supersededBy ?? null,
});

/** Take closed accounts off the commitments they own, in ledger transactions. @param {any} deps @param {string[]} cids @param {Set<string>} closed */
async function eraseOwners(deps, cids, closed) {
  for (let i = 0; i < cids.length; i += ERASE_BATCH) {
    const chunk = new Set(cids.slice(i, i + ERASE_BATCH));
    await mutate(
      deps.store,
      async (state) => {
        const ops = [];
        const commitments = [];
        for (const c of state.commitments) {
          const d = chunk.has(c.id) ? await deps.store.get('commitment', c.id) : null;
          if (chunk.has(c.id) && (!d || d.rev !== c.rev)) throw new TxnConflictError('stale detail');
          if (!d || ![...accountsIn(d)].some((a) => closed.has(a))) {
            commitments.push(c);
            continue;
          }
          const next = { ...withoutAccounts(d, closed), rev: d.rev + 1 };
          if (closed.has(d.owner?.accountId)) next.owner = { ...next.owner, accountId: null };
          ops.push(detailOp(next, d.rev));
          commitments.push({ ...c, rev: next.rev });
        }
        if (!ops.length) return { abort: 0, journal: { type: 'X', actor: 'app' } };
        return { model: { events: state.events, commitments }, ops, journal: { type: 'PRIVACY_ERASE', actor: 'app', summary: `Owner removed from ${ops.length} commitment${ops.length === 1 ? '' : 's'}: account closed` } };
      },
      { sleep: deps.sleep },
    );
  }
}

/** Erase closed accounts from one record. @param {any} deps @param {string} entity @param {string} key @param {Set<string>} closed */
async function eraseRecord(deps, entity, key, closed) {
  const guard = /** @type {any} */ (HOLDERS)[entity].guard;
  for (let i = 0; i < 5; i++) {
    const cur = await deps.store.get(entity, key);
    if (!cur || ![...accountsIn(cur)].some((a) => closed.has(a))) return;
    const cond = [{ attr: guard, op: 'equalTo', value: cur[guard] }];
    /** @type {any} */
    let op;
    if (entity === 'approval_req') op = { op: 'delete', entity, key, cond };
    else if (entity === 'receipt') op = { op: 'set', entity, key, value: erasedReceipt(cur, deps.now()), cond };
    else {
      const value = withoutAccounts(cur, closed);
      if (entity === 'proposal') {
        value.stateVersion = cur.stateVersion + 1;
        if (CLOSABLE.has(cur.state)) value.state = 'WITHDRAWN';
      } else if (guard === 'rev' || guard === 'ver') value[guard] = cur[guard] + 1;
      op = { op: 'set', entity, key, value, cond };
    }
    try {
      await deps.store.transact([op]);
      return;
    } catch (err) {
      if (!(err instanceof TxnConflictError)) throw err;
    }
  }
  throw new TxnConflictError(`${entity} is busy`);
}

/** @param {any} deps @param {Set<string>} closed @param {Map<string, {entity:string, key:string}[]>} holders */
async function erase(deps, closed, holders) {
  /** @type {Map<string, {entity:string, key:string}>} */
  const refs = new Map();
  for (const a of closed) for (const h of holders.get(a) ?? []) refs.set(`${h.entity} ${h.key}`, h);
  const all = [...refs.values()];
  await eraseOwners(deps, all.filter((h) => h.entity === 'commitment').map((h) => h.key), closed);
  for (const h of all) if (h.entity !== 'commitment') await eraseRecord(deps, h.entity, h.key, closed);
  return all.length;
}

/**
 * One reporting cycle. Safe to repeat: a retry reports again and finishes the erasure.
 * Returns counts only; account IDs never reach a log.
 * @param {{store:any, now:()=>number, sleep?:any, reportPersonalData?:(a:{accountId:string, updatedAt:string}[])=>Promise<{accountId:string, status:string}[]>}} deps
 */
export async function runPrivacyReport(deps) {
  if (!deps.reportPersonalData) throw Object.assign(new Error('no reporting client'), { code: 'NO_REPORT_CLIENT' });
  const now = deps.now();
  const st = await deps.store.get('settings', PRIVACY_KEY);
  const { holders, oldest } = await storedAccounts(deps);
  // IDs were read no earlier than the last completed cycle, or the first ledger entry.
  const updatedAt = new Date(st?.lastAt ?? oldest ?? now).toISOString();
  const ids = [...holders.keys()].sort();
  const answers = ids.length ? await deps.reportPersonalData(ids.map((accountId) => ({ accountId, updatedAt }))) : [];
  const closed = new Set(answers.filter((a) => a.status === 'closed' && holders.has(a.accountId)).map((a) => a.accountId));
  let records = 0;
  if (closed.size) {
    // First stop the sync from storing the ID again, then erase; a second pass catches records written meanwhile.
    await saveState(deps.store, (cur) => ({ closed: [...new Set([...(cur?.closed ?? []), ...[...closed].map(closedHash)])] }));
    records += await erase(deps, closed, holders);
    records += await erase(deps, closed, (await storedAccounts(deps)).holders);
  }
  await saveState(deps.store, () => ({ lastAt: now, nextAt: now + CYCLE_MS }));
  return { reported: ids.length, updated: answers.filter((a) => a.status === 'updated').length, closed: closed.size, records };
}
