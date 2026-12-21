// @ts-check
/**
 * "Apply to Jira": write the agreed values of Jira-field commitments back to Jira,
 * AS THE USER who clicks, after an accept (blueprint §9.4, A5).
 *
 * Per field, immediately before each mutation:
 *   1. as the user, re-check visibility and EDIT_ISSUES on that issue;
 *   2. read the current value: already the agreed value → APPLIED (no write);
 *      not the value recorded at accept → CONFLICT (never overwritten);
 *   3. write as the user;
 *   4. read back: agreed → APPLIED; pre-value → FAILED (retry allowed); else CONFLICT.
 * A write that times out or fails with 5xx is AMBIGUOUS and is resolved only by
 * read-back, never by a blind retry. Jira has no compare-and-swap on fields, so a
 * change between step 2 and step 3 can still be overwritten; that window is documented.
 *
 * The outbox record per (receipt, commitment) is claimed with a compare-and-swap on
 * `ver`, so two clicks never write concurrently. No exactly-once claim: the write is an
 * idempotent "set to value", and every outcome is decided by reading Jira.
 * Background jobs never call this: it needs the user's own permissions.
 */
import { asUserCanEditIssue, asUserReadFields, asUserEditFields } from '../adapters/jira.js';
import { FIELD_CID } from '../domain/sourcemap.js';
import { ImpasseError } from '../store/errors.js';
import { TxnConflictError } from '../store/errors.js';
import { getReceipt } from './receiptview.js';
import { JIRA_FIELDS } from './fingerprint.js';
import { outboxKey, writeBackStatus } from './outbox.js';

export const LEASE_MS = 60_000;
const RETRYABLE = new Set(['PENDING', 'FAILED', 'AMBIGUOUS', 'FORBIDDEN', 'NOT_EDITABLE']);

/** @param {{canEdit:(id:string)=>Promise<boolean>, read:(id:string, f:string[])=>Promise<any>, write:(id:string, f:Record<string, any>)=>Promise<string>}} [io] */
const ioOf = (io) => io ?? { canEdit: asUserCanEditIssue, read: asUserReadFields, write: asUserEditFields };

/** How each writable field is read, compared and written. @param {'due'|'start'|'est'} kind @param {string|null} startFieldId */
export function fieldSpec(kind, startFieldId) {
  if (kind === 'due') return { read: ['duedate'], get: (/** @type {any} */ f) => (f.duedate ? String(f.duedate).slice(0, 10) : null), set: (/** @type {any} */ v) => ({ duedate: v }) };
  if (kind === 'start') {
    if (!startFieldId) return null;
    return { read: [startFieldId], get: (/** @type {any} */ f) => (f[startFieldId] ? String(f[startFieldId]).slice(0, 10) : null), set: (/** @type {any} */ v) => ({ [startFieldId]: v }) };
  }
  // Estimates are whole days of 8 h (the same rule discovery reads them with).
  return {
    read: ['timeoriginalestimate'],
    get: (/** @type {any} */ f) => (Number.isSafeInteger(f.timeoriginalestimate) && f.timeoriginalestimate > 0 ? Math.ceil(f.timeoriginalestimate / 28800) : null),
    set: (/** @type {any} */ v) => ({ timetracking: { originalEstimate: `${v * 8}h` } }),
  };
}

/**
 * The write-back plan for a receipt: its Jira-field edits with pre- and agreed values.
 * @param {any} deps @param {string} principal @param {string} receiptId
 */
async function plan(deps, principal, receiptId) {
  const view = await getReceipt(deps, principal, receiptId); // visibility gate: NOT_FOUND otherwise
  const p = view.export.body.proposalId ? await deps.store.get('proposal', view.export.body.proposalId) : null;
  if (!p || p.receiptId !== receiptId) return { view, proposal: p, items: [] };
  const agreed = new Map(view.export.body.commitments.map((/** @type {any} */ c) => [c.id, c.value]));
  const items = [];
  for (const ch of p.changes) {
    if (ch.op !== 'edit') continue;
    const m = FIELD_CID.exec(ch.cid);
    if (!m || !agreed.has(ch.cid) || !(ch.cid in (p.appliedFrom ?? {}))) continue;
    items.push({ cid: ch.cid, issueId: m[1], kind: /** @type {'due'|'start'|'est'} */ (m[2]), from: p.appliedFrom[ch.cid], to: agreed.get(ch.cid) });
  }
  return { view, proposal: p, items };
}

/**
 * Apply a receipt's Jira-field changes as the calling user.
 * @param {any} deps  {store, oracle, now, io?}
 * @param {string} principal @param {{receiptId:string}} input
 */
export async function applyToJira(deps, principal, input) {
  const { view, proposal, items } = await plan(deps, principal, String(input.receiptId ?? ''));
  if (!proposal || (proposal.proposerId !== principal && !proposal.requiredApprovers.includes(principal))) {
    throw new ImpasseError('FORBIDDEN', 'Only the people in this agreement can apply it to Jira.');
  }
  if (!view.valid) {
    throw new ImpasseError('NOT_VALID', `Not applied: this receipt is not valid (${view.statusLine}). Re-check the agreement first.`);
  }
  if (items.length === 0) return { applied: 0, fields: [], writeBack: 'NOT_REQUESTED', note: 'Nothing in this agreement is a Jira field Impasse can set. Change other sources where they live.' };
  const io = ioOf(deps.io);
  // The field the scope was read with, as refresh does; the site setting only for older scopes.
  const scope = proposal.scopeId ? await deps.store.get('scope', proposal.scopeId) : null;
  const startFieldId = scope?.definition?.startFieldId ?? (await deps.store.get('settings', JIRA_FIELDS))?.startFieldId ?? null;
  const results = [];
  for (const it of items.slice(0, 12)) results.push(await applyOne(deps, io, principal, view.receiptId, it, startFieldId));
  const st = await writeBackStatus(deps.store, view.receiptId, items.map((i) => i.cid));
  return { applied: results.filter((r) => r.state === 'APPLIED').length, fields: results, writeBack: st.writeBack };
}

/** @param {any} deps @param {any} io @param {string} principal @param {string} receiptId @param {any} it @param {string|null} startFieldId */
async function applyOne(deps, io, principal, receiptId, it, startFieldId) {
  const key = outboxKey(receiptId, it.cid);
  const now = deps.now();
  // Create the outbox record once; then claim it (CAS on ver) unless it is final or in flight.
  let rec = await deps.store.get('outbox', key);
  if (!rec) {
    const fresh = { state: 'PENDING', ver: 1, receiptId, cid: it.cid, issueId: it.issueId, from: it.from, to: it.to, attempts: 0, createdAt: now };
    try {
      await deps.store.transact([{ op: 'set', entity: 'outbox', key, value: fresh, cond: [{ attr: 'ver', op: 'notExists' }] }]);
    } catch (err) {
      if (!(err instanceof TxnConflictError)) throw err;
    }
    rec = await deps.store.get('outbox', key);
  }
  if (rec.state === 'APPLIED' || rec.state === 'CONFLICT') return { cid: it.cid, state: rec.state };
  if (rec.state === 'APPLYING' && rec.leaseUntil > now) return { cid: it.cid, state: 'APPLYING' };
  if (!RETRYABLE.has(rec.state) && rec.state !== 'APPLYING') return { cid: it.cid, state: rec.state };
  const claimed = { ...rec, state: 'APPLYING', ver: rec.ver + 1, leaseUntil: now + LEASE_MS, attempts: rec.attempts + 1, by: principal };
  try {
    await deps.store.transact([{ op: 'set', entity: 'outbox', key, value: claimed, cond: [{ attr: 'ver', op: 'equalTo', value: rec.ver }] }]);
  } catch (err) {
    if (err instanceof TxnConflictError) return { cid: it.cid, state: 'APPLYING' };
    throw err;
  }

  const outcome = await decide(io, it, startFieldId);
  const done = { ...claimed, state: outcome.state, reason: outcome.reason ?? null, ver: claimed.ver + 1, leaseUntil: 0, at: deps.now() };
  try {
    await deps.store.transact([{ op: 'set', entity: 'outbox', key, value: done, cond: [{ attr: 'ver', op: 'equalTo', value: claimed.ver }] }]);
  } catch (err) {
    // Lease lost to a later attempt; its own read-back decides the record.
    if (!(err instanceof TxnConflictError)) throw err;
  }
  deps.log?.({ event: 'writeback', cid: it.cid, state: outcome.state, reason: outcome.reason ?? null });
  return { cid: it.cid, state: outcome.state, reason: outcome.reason ?? null };
}

/** Steps 1–4 for one field. Exported for tests. @param {any} io @param {any} it @param {string|null} startFieldId */
export async function decide(io, it, startFieldId) {
  const spec = fieldSpec(it.kind, startFieldId);
  if (!spec) return { state: 'NOT_EDITABLE', reason: 'START_FIELD_UNKNOWN' };
  let canEdit = false;
  try {
    canEdit = await io.canEdit(it.issueId);
  } catch {
    return { state: 'FAILED', reason: 'PERMISSION_CHECK_FAILED' };
  }
  if (!canEdit) return { state: 'FORBIDDEN', reason: 'NO_EDIT_PERMISSION' };
  const readNow = async () => spec.get(await io.read(it.issueId, spec.read));
  let current;
  try {
    current = await readNow();
  } catch {
    return { state: 'FAILED', reason: 'READ_FAILED' };
  }
  if (current === it.to) return { state: 'APPLIED', reason: 'ALREADY_SET' };
  if (current !== it.from) return { state: 'CONFLICT', reason: 'CHANGED_SINCE_ACCEPT' };
  const w = await io.write(it.issueId, spec.set(it.to));
  if (w === 'FORBIDDEN') return { state: 'FORBIDDEN', reason: 'WRITE_REFUSED' };
  if (w === 'NOT_EDITABLE') return { state: 'NOT_EDITABLE', reason: 'FIELD_NOT_EDITABLE' };
  let after;
  try {
    after = await readNow();
  } catch {
    return { state: 'AMBIGUOUS', reason: 'READ_BACK_FAILED' };
  }
  if (after === it.to) return { state: 'APPLIED', reason: w === 'OK' ? null : 'CONFIRMED_BY_READ_BACK' };
  if (after === it.from) return { state: w === 'OK' ? 'AMBIGUOUS' : 'FAILED', reason: w === 'OK' ? 'WRITE_NOT_VISIBLE' : 'NOT_WRITTEN' };
  return { state: 'CONFLICT', reason: 'CHANGED_DURING_WRITE' };
}
