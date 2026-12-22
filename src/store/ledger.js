// @ts-check
/**
 * The authoritative ledger (blueprint §5).
 *
 * One `ledger/head` record holds the compact commitment network for the whole
 * installation. Every authoritative mutation is ONE transaction that
 *   - compare-and-swaps head.version N → N+1           (L1)
 *   - creates journal/jrn:<N+1> with notExists          (L1, L4)
 *   - writes every commitment detail whose rev changed  (L2, enforced here)
 *   - plus caller ops (proposal, receipt, job fence …)  (≤ 25 ops total)
 * Decisions read by key only (L5); index queries serve listings.
 */
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import { getMany, BATCH_GET_MAX } from './many.js';
import { hashOf, sha256Hex } from '../domain/canonical.js';
import { versionKey } from '../domain/ids.js';
import { ImpasseError, TxnConflictError } from './errors.js';
import { LIMITS, sizeOf } from './entities.js';

export const HEAD_KEY = 'head';
const EVENT_KIND = { start: 's', finish: 'f', milestone: 'm' };
const EVENT_KIND_BACK = { s: 'start', f: 'finish', m: 'milestone' };
const LABEL_MAX = 80;

/**
 * @typedef {import('../domain/model.js').EventDef} EventDef
 * @typedef {import('../domain/model.js').Commitment & {rev:number, src?:string|null}} HeadCommitment
 * @typedef {{version:number, events:EventDef[], commitments:HeadCommitment[], graphHash:string, updatedAt:number}} LedgerState
 * @typedef {import('./memory.js').TxnOp} TxnOp
 */

/** @param {EventDef} e */
function encodeEvent(e) {
  return [e.id, /** @type {any} */ (EVENT_KIND)[e.kind] ?? 'm', e.task ?? null, e.lane ?? null, String(e.label ?? '').slice(0, LABEL_MAX)];
}
/** @param {any[]} t @returns {EventDef} */
function decodeEvent(t) {
  /** @type {any} */
  const e = { id: t[0], kind: /** @type {any} */ (EVENT_KIND_BACK)[t[1]], label: t[4] };
  if (t[2] !== null) e.task = t[2];
  if (t[3] !== null) e.lane = t[3];
  return e;
}

/** @param {HeadCommitment} c */
function encodeCommitment(c) {
  const s = c.subject || {};
  let a = null;
  let b = null;
  if (c.kind === 'DURATION') a = s.task;
  else if (c.kind === 'RELEASE' || c.kind === 'DEADLINE') a = s.event;
  else {
    a = s.from;
    b = s.to;
  }
  return [c.id, c.kind, a, b, c.value, c.strength === 'NEGOTIABLE' ? 'N' : 'H', c.flex ?? 0, c.cost ?? 1, c.status, c.promise ? 1 : 0, c.rev, c.src ?? null];
}
/** @param {any[]} t @returns {HeadCommitment} */
function decodeCommitment(t) {
  const [id, kind, a, b, value, strength, flex, cost, status, promise, rev, src] = t;
  const subject = kind === 'DURATION' ? { task: a } : kind === 'RELEASE' || kind === 'DEADLINE' ? { event: a } : { from: a, to: b };
  /** @type {any} */
  const c = { id, kind, subject, value, strength: strength === 'N' ? 'NEGOTIABLE' : 'HARD', flex, cost, status, rev, src };
  if (promise) c.promise = true;
  return c;
}

const byId = (/** @type {{id:string}} */ x, /** @type {{id:string}} */ y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0);

/** @param {{events:EventDef[], commitments:HeadCommitment[]}} m */
export function encodeModel(m) {
  return {
    events: [...m.events].sort(byId).map(encodeEvent),
    commitments: [...m.commitments].sort(byId).map(encodeCommitment),
  };
}

/**
 * canonicalize(encoded), computed with one JSON.stringify: the encoded model holds only
 * arrays, strings, null and integers, keys in sorted order ("commitments" < "events"),
 * for which canonical JSON and JSON.stringify agree (test/ledger.test.js checks this).
 * Non-integer numbers are refused here exactly as canonicalize refuses them.
 * @param {{events:any[][], commitments:any[][]}} encoded
 */
function canonicalModelJson(encoded) {
  for (const rows of [encoded.commitments, encoded.events]) {
    for (const row of rows) for (const x of row) if (typeof x === 'number' && !Number.isSafeInteger(x)) throw new TypeError('canonical JSON allows safe integers only');
  }
  return JSON.stringify({ commitments: encoded.commitments, events: encoded.events });
}

/**
 * The stored head record (schema 2): the compact model as raw-deflate + base64 in
 * the same single record, so capacity grows without changing the one-record CAS.
 * graphHash is over the uncompressed model, exactly as in schema 1.
 * @param {{events:EventDef[], commitments:HeadCommitment[]}} m @param {number} version @param {number} updatedAt
 * @returns {{record: any, storedBytes: number, rawBytes: number}}
 */
export function headRecord(m, version, updatedAt) {
  const encoded = encodeModel(m);
  const json = canonicalModelJson(encoded);
  const record = { version, schemaVersion: 2, z: deflateRawSync(Buffer.from(json, 'utf8'), { level: 6 }).toString('base64'), graphHash: sha256Hex(json), updatedAt };
  lastInflated = { z: record.z, body: encoded };
  return { record, storedBytes: sizeOf(record), rawBytes: Buffer.byteLength(json, 'utf8') };
}

/** Share of the head's capacity a stored head would use: the larger of its stored and uncompressed shares (0..1+). @param {{storedBytes:number, rawBytes:number}} h */
export const headLoad = (h) => Math.max(h.storedBytes / LIMITS.headBytes, h.rawBytes / LIMITS.headRawBytes);

/**
 * Last decompressed head body, keyed by the exact compressed text: a hit means the
 * stored bytes are identical, so the result is too. The tuples are only read (decode
 * builds new objects), never handed out. Saves one inflate per read when a writer
 * re-reads the head it just wrote (sync batches) or nothing changed in between.
 * @type {{z:string, body:any}|null}
 */
let lastInflated = null;
/** @param {string} z */
function inflated(z) {
  if (lastInflated?.z === z) return lastInflated.body;
  const body = JSON.parse(inflateRawSync(Buffer.from(z, 'base64'), { maxOutputLength: 2 * LIMITS.headRawBytes }).toString('utf8'));
  lastInflated = { z, body };
  return body;
}

/** @param {any} raw @returns {LedgerState} */
export function decodeHead(raw) {
  if (!raw) return { version: 0, events: [], commitments: [], graphHash: hashOf({ events: [], commitments: [] }), updatedAt: 0 };
  // Schema 1 (plain tuples) is still read; every write stores schema 2.
  const body = raw.schemaVersion === 2 ? inflated(raw.z) : raw;
  return {
    version: raw.version,
    events: body.events.map(decodeEvent),
    commitments: body.commitments.map(decodeCommitment),
    graphHash: raw.graphHash,
    updatedAt: raw.updatedAt,
  };
}

/** @param {any} store @returns {Promise<LedgerState>} */
export async function readHead(store) {
  return decodeHead(await store.get('ledger', HEAD_KEY));
}

/**
 * Consistent snapshot of the head plus detail records (seqlock, §5.3).
 * @param {any} store
 * @param {string[]} cids  details to load (must be in the head)
 * @returns {Promise<{state: LedgerState, details: Map<string, any>}>}
 */
export async function snapshot(store, cids) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const state = await readHead(store);
    const revs = new Map(state.commitments.map((c) => [c.id, c.rev]));
    /** @type {Map<string, any>} */
    const details = new Map();
    let consistent = true;
    for (let i = 0; i < cids.length && consistent; i += BATCH_GET_MAX) {
      const chunk = cids.slice(i, i + BATCH_GET_MAX);
      const got = await getMany(store, 'commitment', chunk);
      chunk.forEach((cid, j) => {
        const d = got[j];
        if (!revs.has(cid)) return; // not (or no longer) in the head: skipped
        if (!d || d.rev !== revs.get(cid)) consistent = false;
        else details.set(cid, d);
      });
    }
    if (consistent) return { state, details };
  }
  throw new ImpasseError('STATE_CHANGING', 'The ledger is changing; try again.');
}

/** Detail write for one commitment (L2). @param {any} detail @param {number|null} prevRev@returns {TxnOp}  */
export function detailOp(detail, prevRev) {
  // People are stored as account IDs only. Records written before 2026-12-22 may hold a
  // display name: it goes the next time the record is saved.
  if (detail.owner && 'name' in detail.owner) {
    const { name: _name, ...owner } = detail.owner;
    detail = { ...detail, owner };
  }
  return {
    op: 'set',
    entity: 'commitment',
    key: detail.id,
    value: detail,
    cond: prevRev === null ? [{ attr: 'rev', op: 'notExists' }] : [{ attr: 'rev', op: 'equalTo', value: prevRev }],
  };
}

const defaultSleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));

/**
 * @typedef {Object} Plan
 * @property {{events:EventDef[], commitments:HeadCommitment[]}} [model]  new full model (omit: unchanged)
 * @property {TxnOp[]} [ops]                                               detail writes + caller ops
 * @property {{type:string, actor:string, summary?:string, ref?:string|undefined}} journal
 * @property {any} [result]
 * @property {any} [abort]   if set, nothing is written and this is returned
 * @property {boolean} [unchanged]  with abort: still apply `ops`, only if the head has not moved
 */

/**
 * Run an authoritative mutation with bounded optimistic retries.
 * The builder is re-run on every attempt against the freshly read head.
 * @param {any} store
 * @param {(state: LedgerState, attempt: number) => Promise<Plan>} build
 * @param {{retries?: number, sleep?: (ms:number)=>Promise<void>, now?: () => number, random?: () => number}} [opts]
 * @returns {Promise<{committed: boolean, version: number, result: any}>}
 */
export async function mutate(store, build, opts = {}) {
  const retries = opts.retries ?? 5;
  const sleep = opts.sleep ?? defaultSleep;
  const now = opts.now ?? Date.now;
  const random = opts.random ?? Math.random;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const state = await readHead(store);
    /** @type {Plan} */
    let plan;
    try {
      plan = await build(state, attempt);
    } catch (err) {
      // a builder that saw an inconsistent read asks for a fresh attempt
      if (!(err instanceof TxnConflictError) || attempt === retries) throw err;
      await sleep(50 + Math.floor(random() * 350));
      continue;
    }
    if (plan.abort !== undefined) {
      if (!plan.unchanged) return { committed: false, version: state.version, result: plan.abort };
      // Nothing to record: apply the caller's ops against the head that was read, without a new version.
      const check = /** @type {TxnOp} */ ({ op: 'check', entity: 'ledger', key: HEAD_KEY, cond: [{ attr: 'version', op: state.version === 0 ? 'notExists' : 'equalTo', ...(state.version === 0 ? {} : { value: state.version }) }] });
      try {
        await store.transact([check, ...(plan.ops ?? [])]);
        return { committed: false, version: state.version, result: plan.abort };
      } catch (err) {
        if (!(err instanceof TxnConflictError)) throw err;
        if (attempt === retries) break;
        await sleep(50 + Math.floor(random() * 350));
        continue;
      }
    }
    const model = plan.model ?? { events: state.events, commitments: state.commitments };
    const version = state.version + 1;
    const built = headRecord(model, version, now());
    const head = built.record;
    if (headLoad(built) > 1) {
      throw new ImpasseError('CAPACITY', 'This site has reached the ledger capacity of this version of Impasse.', { headBytes: built.storedBytes, rawBytes: built.rawBytes, limit: LIMITS.headBytes, rawLimit: LIMITS.headRawBytes });
    }
    const ops = plan.ops ?? [];
    assertDetailsMatch(state, model.commitments, ops);
    /** @type {TxnOp[]} */
    const txn = [
      {
        op: 'set',
        entity: 'ledger',
        key: HEAD_KEY,
        value: head,
        cond: state.version === 0 ? [{ attr: 'version', op: 'notExists' }] : [{ attr: 'version', op: 'equalTo', value: state.version }],
      },
      {
        op: 'set',
        entity: 'journal',
        key: `jrn:${versionKey(version)}`,
        value: { version, ...plan.journal, at: now(), changes: revChanges(state.commitments, model.commitments), graphHash: head.graphHash },
        cond: [{ attr: 'version', op: 'notExists' }],
      },
      ...ops,
    ];
    if (txn.length > 25) throw new Error(`ledger transaction too large: ${txn.length} operations`);
    let total = 0;
    for (const op of txn) {
      if (op.op !== 'set') continue;
      const bytes = sizeOf(op.value);
      if (op.entity !== 'ledger' && bytes > LIMITS.recordBytes) throw new ImpasseError('CAPACITY', `Record too large (${op.entity}).`, { bytes });
      total += bytes;
    }
    if (total > LIMITS.txnBytes) throw new ImpasseError('CAPACITY', 'Change too large to record at once.', { total });
    try {
      await store.transact(txn);
      return { committed: true, version, result: plan.result };
    } catch (err) {
      if (!(err instanceof TxnConflictError)) throw err;
      if (attempt === retries) break;
      await sleep(50 + Math.floor(random() * 350));
    }
  }
  throw new ImpasseError('BUSY_RETRY', 'Impasse is busy recording another change. Try again.');
}

/** @param {HeadCommitment[]} before @param {HeadCommitment[]} after */
function revChanges(before, after) {
  const b = new Map(before.map((c) => [c.id, c.rev]));
  const a = new Map(after.map((c) => [c.id, c.rev]));
  /** @type {{cid:string, from:number|null, to:number|null}[]} */
  const out = [];
  for (const [cid, rev] of a) if (b.get(cid) !== rev) out.push({ cid, from: b.get(cid) ?? null, to: rev });
  for (const [cid, rev] of b) if (!a.has(cid)) out.push({ cid, from: rev, to: null });
  return out.sort((x, y) => (x.cid < y.cid ? -1 : 1));
}

/**
 * L2 by construction: every commitment whose rev changed (or that was added)
 * must have a detail write with the same rev in this transaction, conditioned
 * on the previous rev. Removal from the head is not allowed (status changes
 * instead), so the journal stays a complete history.
 * @param {LedgerState} state @param {HeadCommitment[]} next @param {TxnOp[]} ops
 */
function assertDetailsMatch(state, next, ops) {
  const prev = new Map(state.commitments.map((c) => [c.id, c.rev]));
  const nextIds = new Set(next.map((c) => c.id));
  for (const id of prev.keys()) if (!nextIds.has(id)) throw new Error(`commitment ${id} removed from head; set a status instead`);
  const writes = new Map(ops.filter((o) => o.entity === 'commitment' && o.op === 'set').map((o) => [o.key, /** @type {any} */ (o)]));
  for (const c of next) {
    const before = prev.get(c.id);
    if (before === c.rev) {
      if (writes.has(c.id)) throw new Error(`detail for ${c.id} written without a rev change`);
      continue;
    }
    if (!Number.isSafeInteger(c.rev) || (before !== undefined && c.rev !== before + 1) || (before === undefined && c.rev !== 1)) {
      throw new Error(`commitment ${c.id} rev must advance by exactly 1`);
    }
    const w = writes.get(c.id);
    if (!w || w.value.rev !== c.rev) throw new Error(`commitment ${c.id} changed without its detail record (L2)`);
    const expected = before === undefined ? 'notExists' : 'equalTo';
    if (!w.cond || w.cond[0].op !== expected || (expected === 'equalTo' && w.cond[0].value !== before)) {
      throw new Error(`detail write for ${c.id} must be conditioned on rev ${before ?? 'absent'}`);
    }
  }
}
