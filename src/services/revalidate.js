// @ts-check
/**
 * Revalidation (blueprint §8, A2, A6.5). Runs as the app (background), so it
 * only changes receipt lifecycle and never returns data to a user.
 *
 *  CURRENT              → nothing to do
 *  UNKNOWN              → retry later (sources unreadable)
 *  STALE & infeasible   → lifecycle BROKEN, with the proof's commitment ids
 *  STALE & feasible     → new receipt that SUPERSEDES the old one; approvals are
 *                         carried only for approvers whose binding hash on the
 *                         current state is unchanged, the rest NEEDS_REAPPROVAL
 */
import { getMany } from '../store/many.js';
import { ulid, touchedEvents } from '../domain/ids.js';
import { acceptCheck } from '../domain/components.js';
import { schedule } from '../domain/solver.js';
import { hashOf } from '../domain/canonical.js';
import { readHead } from '../store/ledger.js';
import { TxnConflictError } from '../store/errors.js';
import { checkFreshness, buildReceiptBody, sealReceipt } from './receipts.js';
import { bindings } from './negotiation.js';

/** @param {{store:any, now:()=>number}} deps @param {string} receiptId */
export async function revalidate(deps, receiptId) {
  const rec = await deps.store.get('receipt', receiptId);
  if (!rec || rec.lifecycle !== 'ACTIVE') return { status: 'SKIPPED' };
  const current = new Map();
  const ids_ = rec.body.commitments.map((/** @type {any} */ c) => c.id);
  (await getMany(deps.store, 'commitment', ids_)).forEach((d, i) => current.set(ids_[i], d ?? null));
  const fresh = checkFreshness(rec.body, current);
  // Never re-issue or break a receipt while one of its sources cannot be read.
  if ([...current.values()].some((d) => d?.unavailable)) return { status: 'UNKNOWN' };
  if (fresh.status !== 'STALE') return { status: fresh.status };

  const state = await readHead(deps.store);
  const evs = rec.body.events.map((/** @type {any} */ e) => e.id);
  const check = acceptCheck(state, evs);
  if (!check.ok) {
    const proofCids = [...new Set((check.verdict?.proofs?.[0]?.edges ?? []).map((/** @type {any} */ e) => e.cid).filter(Boolean))].sort();
    await cas(deps.store, rec, { lifecycle: 'BROKEN', brokenBy: { at: deps.now(), reason: check.reason, proofCids, changed: fresh.changed } });
    return { status: 'BROKEN', proofCids, changed: fresh.changed };
  }

  // Which approvals still bind?
  const p = rec.body.proposalId ? await deps.store.get('proposal', rec.body.proposalId) : null;
  const carried = [];
  const needs = [];
  if (p) {
    const touched = new Set();
    for (const ch of p.changes) {
      const c = ch.op === 'edit' ? state.commitments.find((x) => x.id === ch.cid) : ch.commitment;
      if (c) touchedEvents(c).forEach((e) => touched.add(e));
    }
    const ownerOf = new Map();
    for (const ch of p.changes) if (ch.op === 'edit') ownerOf.set(ch.cid, current.get(ch.cid)?.owner?.accountId ?? null);
    // Consequences of the agreement as it stands now (changes already applied).
    const b = bindings(p, { model: { events: state.events, commitments: state.commitments }, touched }, ownerOf);
    for (const a of rec.body.approvals) {
      if (b.byApprover.get(a.accountId)?.hash === a.bindingHash) carried.push(a);
      else needs.push(a.accountId);
    }
  }

  const cids = [...check.graph.commitments.keys()];
  const unread = cids.filter((cid) => !current.get(cid));
  (await getMany(deps.store, 'commitment', unread)).forEach((d, i) => current.set(unread[i], d));
  const details = cids.map((cid) => current.get(cid));
  const ids = new Set(check.graph.nodes);
  const id = `rcpt:${ulid(deps.now())}`;
  const body = buildReceiptBody({
    id,
    scopeId: rec.body.scopeId,
    proposalId: rec.body.proposalId,
    components: check.components,
    ledgerVersion: state.version,
    graphHash: hashOf(check.graph.edges.map((e) => [e.id, e.from, e.to, e.w])),
    prevReceiptHash: rec.contentHash,
    events: state.events.filter((e) => ids.has(e.id)),
    commitments: details,
    witness: schedule(check.graph).earliest,
    assumptions: rec.body.assumptions,
    approvals: carried,
    acceptedBy: { accountId: 'app', channel: 'revalidation', declaredAgent: null },
    sourcesCheckedAt: deps.now(),
    issuedAt: deps.now(),
  });
  const next = await sealReceipt(deps.store, body, { now: deps.now() });
  if (needs.length) next.authorization = { status: 'NEEDS_REAPPROVAL', needs: needs.sort() };
  try {
    await deps.store.transact([
      { op: 'set', entity: 'receipt', key: rec.id, value: { ...rec, lifecycle: 'SUPERSEDED', supersededBy: id }, cond: [{ attr: 'lifecycle', op: 'equalTo', value: 'ACTIVE' }] },
      { op: 'set', entity: 'receipt', key: id, value: next, cond: [{ attr: 'lifecycle', op: 'notExists' }] },
    ]);
  } catch (err) {
    if (err instanceof TxnConflictError) return { status: 'RACED' };
    throw err;
  }
  return { status: 'SUPERSEDED', receiptId: id, needsReapproval: needs };
}

/** @param {any} store @param {any} rec @param {any} patch */
async function cas(store, rec, patch) {
  try {
    await store.transact([{ op: 'set', entity: 'receipt', key: rec.id, value: { ...rec, ...patch }, cond: [{ attr: 'lifecycle', op: 'equalTo', value: rec.lifecycle }] }]);
    return true;
  } catch (err) {
    if (err instanceof TxnConflictError) return false;
    throw err;
  }
}
