// @ts-check
/**
 * Background jobs with atomic dedup, leases and fencing (blueprint §9.1, A5).
 *
 *  enqueue  : create job/<dedupKey> with notExists → duplicates are dropped atomically
 *  claim    : CAS jobVersion; state → RUNNING; fence += 1; new lease
 *  commit   : the result is committed in ONE transaction that also contains the
 *             job write conditioned on {fence == myFence, state == RUNNING}.
 *             A worker whose lease expired and was reclaimed has a stale fence,
 *             so its commit fails atomically and its result is discarded.
 *  fail     : RETRY_WAIT with backoff 30/60/120/300/600 s, DEAD after 5 attempts
 */
import { randomBytes } from 'node:crypto';
import { TxnConflictError, ImpasseError } from './errors.js';

export const MAX_ATTEMPTS = 5;
export const BACKOFF_SECONDS = [30, 60, 120, 300, 600];

/**
 * The create-once job operation, for callers that enqueue inside their own transaction.
 * @param {{key:string, type:string, payload:Record<string, unknown>, now:number}} job
 * @returns {import('./memory.js').TxnOp}
 */
export function enqueueOp({ key, type, payload, now }) {
  return {
    op: 'set',
    entity: 'job',
    key,
    value: { key, type, payload, state: 'QUEUED', jobVersion: 1, fence: 0, attempt: 0, nextAt: now, createdAt: now, leaseUntil: 0 },
    cond: [{ attr: 'jobVersion', op: 'notExists' }],
  };
}

/**
 * @param {any} store
 * @param {{key:string, type:string, payload:Record<string, unknown>, now:number}} job
 * @returns {Promise<{created:boolean}>}
 */
export async function enqueue(store, { key, type, payload, now }) {
  try {
    await store.transact([enqueueOp({ key, type, payload, now })]);
    return { created: true };
  } catch (err) {
    if (err instanceof TxnConflictError) return { created: false };
    throw err;
  }
}

/**
 * @typedef {{key:string, fence:number, jobVersion:number, attempt:number, job:any}} Claim
 */

/**
 * Claim a job if it is runnable now (queued, due for retry, or lease expired).
 * @param {any} store @param {string} key
 * @param {{now:number, leaseMs:number}} o
 * @returns {Promise<Claim|null>}
 */
export async function claim(store, key, { now, leaseMs }) {
  const job = await store.get('job', key);
  if (!job) return null;
  const runnable =
    ((job.state === 'QUEUED' || job.state === 'RETRY_WAIT') && job.nextAt <= now) || (job.state === 'RUNNING' && job.leaseUntil < now);
  if (!runnable) return null;
  const next = {
    ...job,
    state: 'RUNNING',
    jobVersion: job.jobVersion + 1,
    fence: job.fence + 1,
    attempt: job.attempt + 1,
    leaseUntil: now + leaseMs,
    leaseToken: randomBytes(8).toString('hex'),
    claimedAt: now,
  };
  try {
    await store.transact([{ op: 'set', entity: 'job', key, value: next, cond: [{ attr: 'jobVersion', op: 'equalTo', value: job.jobVersion }] }]);
  } catch (err) {
    if (err instanceof TxnConflictError) return null;
    throw err;
  }
  return { key, fence: next.fence, jobVersion: next.jobVersion, attempt: next.attempt, job: next };
}

/**
 * The fenced job write that MUST be part of every result transaction.
 * @param {Claim} c @param {'SUCCEEDED'|'RETRY_WAIT'|'DEAD'} state @param {Record<string, unknown>} [extra]
 */
export function fencedJobOp(c, state, extra = {}) {
  return {
    op: 'set',
    entity: 'job',
    key: c.key,
    value: { ...c.job, ...extra, state, jobVersion: c.jobVersion + 1, leaseUntil: 0 },
    cond: [
      { attr: 'fence', op: 'equalTo', value: c.fence },
      { attr: 'state', op: 'equalTo', value: 'RUNNING' },
    ],
  };
}

/** Fence check without finishing the job (intermediate batches of one job). @param {Claim} c */
export function fenceCheckOp(c) {
  return { op: 'check', entity: 'job', key: c.key, cond: [{ attr: 'fence', op: 'equalTo', value: c.fence }, { attr: 'state', op: 'equalTo', value: 'RUNNING' }] };
}

/** Is this claim still the owner? (cheap pre-check; the commit condition is authoritative) */
export async function stillOwner(store, /** @type {Claim} */ c) {
  const job = await store.get('job', c.key);
  return !!job && job.fence === c.fence && job.state === 'RUNNING';
}

/**
 * Commit a result together with the fenced completion.
 * @param {any} store @param {Claim} c @param {any[]} resultOps @param {{now:number}} o
 */
export async function complete(store, c, resultOps, { now }) {
  try {
    await store.transact([fencedJobOp(c, 'SUCCEEDED', { finishedAt: now }), ...resultOps]);
  } catch (err) {
    if (err instanceof TxnConflictError && !(await stillOwner(store, c))) {
      throw new ImpasseError('FENCED', 'Job lease was lost; result discarded.');
    }
    throw err;
  }
}

/**
 * Record a failed attempt (fenced). Returns the new state, or 'FENCED'.
 * @param {any} store @param {Claim} c @param {{now:number, error:string}} o
 */
export async function fail(store, c, { now, error }) {
  const dead = c.attempt >= MAX_ATTEMPTS;
  const state = dead ? 'DEAD' : 'RETRY_WAIT';
  const nextAt = dead ? 0 : now + BACKOFF_SECONDS[Math.min(c.attempt - 1, BACKOFF_SECONDS.length - 1)] * 1000;
  try {
    await store.transact([fencedJobOp(c, state, { nextAt, lastError: String(error).slice(0, 200), failedAt: now })]);
    return state;
  } catch (err) {
    if (err instanceof TxnConflictError) return 'FENCED';
    throw err;
  }
}

/**
 * Manual retry of a DEAD job (admin). CAS on jobVersion.
 * @param {any} store @param {string} key @param {{now:number}} o
 */
export async function retryDead(store, key, { now }) {
  const job = await store.get('job', key);
  if (!job || job.state !== 'DEAD') return false;
  try {
    await store.transact([
      { op: 'set', entity: 'job', key, value: { ...job, state: 'QUEUED', attempt: 0, nextAt: now, jobVersion: job.jobVersion + 1 }, cond: [{ attr: 'jobVersion', op: 'equalTo', value: job.jobVersion }] },
    ]);
    return true;
  } catch (err) {
    if (err instanceof TxnConflictError) return false;
    throw err;
  }
}

/**
 * Candidates for the sweep (listing only; claim re-checks strongly).
 * @param {any} store @param {{now:number, limit?:number}} o
 */
export async function dueJobs(store, { now, limit = 50 }) {
  const out = [];
  for (const state of ['QUEUED', 'RETRY_WAIT', 'RUNNING']) {
    const rows = await store.query('job', { attr: 'state', equals: state, limit: 200 });
    for (const r of rows) {
      const j = r.value;
      if ((state === 'RUNNING' && j.leaseUntil < now) || (state !== 'RUNNING' && j.nextAt <= now)) out.push(r.key);
      if (out.length >= limit) return out;
    }
  }
  return out;
}
