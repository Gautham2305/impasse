// @ts-check
/**
 * Background work (blueprint §9, A5): source-change hints, the job runner and
 * the hourly sweep. Runs as the app; only records observed source state and
 * revalidates receipts. Never writes user-attributed data.
 * `push(key, delaySeconds)` hands a job key to the platform queue.
 */
import { enqueue, claim, complete, fail, dueJobs } from '../store/jobs.js';
import { sweepReservations } from '../store/budget.js';
import { readHead } from '../store/ledger.js';
import { ImpasseError } from '../store/errors.js';
import { refreshSources } from './fingerprint.js';
import { revalidate } from './revalidate.js';
import { expireProposals } from './negotiation.js';
import { runNotify } from './notify.js';
import { membersOf } from './view.js';
import { reportDue, runPrivacyReport } from './privacy.js';

export const LEASE_MS = 120_000;
/** The report may wait out Forge's read limit; its consumer stops at 300 s. */
const PRIVACY_LEASE_MS = 300_000;
const HOUR = 3_600_000;
/** Opening a scope re-reads its sources at most once per this window. */
export const OPEN_POLL_MS = 300_000;

/**
 * A product event says a source may have changed. Triggers are hints: the job
 * re-reads the current source; older or equal versions are no-ops in sync.
 * @param {any} deps @param {{anchor:string, version:string|number, deleted?:boolean}} hint @param {(key:string, delay?:number)=>Promise<void>} push
 */
export async function onSourceHint(deps, hint, push) {
  if (!/^[ip]:\d{1,20}$/.test(hint.anchor)) return { ignored: 'bad_anchor' };
  const head = await readHead(deps.store);
  const cids = head.commitments.filter((c) => (c.src ?? '').split(',').includes(hint.anchor)).map((c) => c.id);
  if (cids.length === 0) return { ignored: 'not_tracked' };
  const key = `sync:${hint.anchor}:${String(hint.version).slice(0, 24)}`;
  const r = await enqueue(deps.store, { key, type: 'refresh', payload: { cids: cids.slice(0, 200), ...(hint.deleted ? { deletedAnchors: [hint.anchor] } : {}) }, now: deps.now() });
  if (r.created) await push(key);
  return { enqueued: r.created, key };
}

/**
 * Poll-on-open (blueprint §5.6, §9.2): someone opened a scope, so queue one
 * background re-read of its sources. Covers changes no event reported. The
 * caller must already have passed the scope's visibility check.
 * @param {any} deps @param {string} scopeId @param {(key:string, delay?:number)=>Promise<void>} push
 */
export async function pollOnOpen(deps, scopeId, push) {
  const scope = await deps.store.get('scope', scopeId);
  if (!scope) return { enqueued: false };
  const head = await readHead(deps.store);
  const members = membersOf(scope, head);
  const cids = head.commitments.filter((c) => members.has(c.id) && c.src).map((c) => c.id);
  if (cids.length === 0) return { enqueued: false };
  const key = `sync:open:${scopeId}:${Math.floor(deps.now() / OPEN_POLL_MS)}`;
  const r = await enqueue(deps.store, { key, type: 'refresh', payload: { cids: cids.slice(0, 600) }, now: deps.now() });
  if (r.created) await push(key);
  return { enqueued: r.created, key };
}

/**
 * Run one job under a fenced claim.
 * @param {any} deps @param {string} key @param {(key:string, delay?:number)=>Promise<void>} push
 */
export async function runJob(deps, key, push) {
  const c = await claim(deps.store, key, { now: deps.now(), leaseMs: key.startsWith('privacy:') ? PRIVACY_LEASE_MS : LEASE_MS });
  if (!c) return { skipped: true };
  try {
    if (c.job.type === 'refresh') {
      const r = await refreshSources(deps, c.job.payload.cids, { claim: c, deletedAnchors: c.job.payload.deletedAnchors });
      if (!r.finishedJob) await complete(deps.store, c, [], { now: deps.now() });
      return { done: true, changed: r.changed };
    }
    if (c.job.type === 'reval') {
      const rec = await deps.store.get('receipt', c.job.payload.receiptId);
      if (!rec || rec.lifecycle !== 'ACTIVE') {
        await complete(deps.store, c, [], { now: deps.now() });
        return { done: true, outcome: 'NOT_ACTIVE' };
      }
      const scope = rec.scopeId ? await deps.store.get('scope', rec.scopeId) : undefined;
      const r = await refreshSources(deps, rec.body.commitments.map((/** @type {any} */ x) => x.id), { claim: c, scope });
      if (!r.finishedJob) await complete(deps.store, c, [], { now: deps.now() });
      const out = await revalidate(deps, rec.id);
      return { done: true, outcome: out.status };
    }
    if (c.job.type === 'notify') {
      const r = await runNotify(deps, c.job.payload, key);
      await complete(deps.store, c, [], { now: deps.now() });
      return { done: true, outcome: r.outcome };
    }
    if (c.job.type === 'privacy') {
      const r = await runPrivacyReport(deps);
      await complete(deps.store, c, [], { now: deps.now() });
      return { done: true, outcome: 'REPORTED', ...r };
    }
    await complete(deps.store, c, [], { now: deps.now() });
    return { done: true, outcome: 'UNKNOWN_TYPE' };
  } catch (err) {
    if (err instanceof ImpasseError && err.code === 'FENCED') return { fenced: true };
    deps.log?.({ event: 'job_failed', key, type: c.job.type, attempt: c.attempt, code: /** @type {any} */ (err)?.code ?? /** @type {any} */ (err)?.name });
    try {
      const state = await fail(deps.store, c, { now: deps.now(), error: String(/** @type {any} */ (err)?.code ?? 'ERROR') });
      const job = state === 'RETRY_WAIT' ? await deps.store.get('job', key) : null;
      if (job) await push(key, Math.max(1, Math.ceil((job.nextAt - deps.now()) / 1000)));
    } catch {
      // lost the lease while failing: the new owner handles it
    }
    return { failed: true };
  }
}

/**
 * Hourly sweep: settle abandoned LLM reservations, expire proposals, re-push
 * due jobs (lost events, expired leases), schedule receipt revalidation and, every
 * 7 days, the personal data report.
 * @param {any} deps @param {(key:string, delay?:number)=>Promise<void>} push
 */
export async function sweep(deps, push) {
  const now = deps.now();
  const swept = await sweepReservations(deps.store, { now });
  const expired = await expireProposals(deps);
  const due = await dueJobs(deps.store, { now, limit: 50 });
  for (const key of due) await push(key);
  const active = await deps.store.query('receipt', { attr: 'lifecycle', equals: 'ACTIVE', limit: 50 });
  let scheduled = 0;
  const bucket = Math.floor(now / HOUR);
  for (const { key } of active) {
    const jobKey = `reval:${key}:${bucket}`;
    const r = await enqueue(deps.store, { key: jobKey, type: 'reval', payload: { receiptId: key }, now });
    if (r.created) {
      await push(jobKey);
      scheduled++;
    }
  }
  if (deps.reportPersonalData) {
    const key = await reportDue(deps.store, now);
    if (key && (await enqueue(deps.store, { key, type: 'privacy', payload: {}, now })).created) await push(key);
  }
  return { swept, expired, repushed: due.length, scheduled };
}
