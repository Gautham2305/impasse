// @ts-check
/**
 * Approval notifications as Jira comments (blueprint §6.3, A4, A5).
 *
 * One comment per (proposal revision, issue), posted AS THE APP on the issue that
 * holds the commitment the approver owns. The text is a fixed template: no values,
 * dates, scope names or other parties. Delivery is at-least-once: each comment
 * carries the comment property `impasse.outbox = {id}`; before posting, the app's
 * recent comments are checked for that marker, and after posting any duplicate the
 * app authored for the same marker is reconciled by deleting the newer one.
 * No exactly-once claim.
 *
 * One of the three modules allowed to use asApp* adapters (boundary test).
 */
import { asAppListAppComments, asAppCommentMarker, asAppAddMarkedComment, asAppDeleteComment, asAppNewestIssueId, asAppIssueIdForKey } from '../adapters/jira.js';

export const NOTIFY_TEXT = 'Impasse: a proposed change to a commitment on this issue is waiting for review by its owner. Open Apps → Impasse → Approvals to review it.';

/** ADF body for the fixed template. */
export const notifyAdf = () => ({ type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: NOTIFY_TEXT }] }] });

export const notifyKey = (/** @type {string} */ proposalId, /** @type {number} */ revision, /** @type {string} */ issueId) => `notify:${proposalId}:r${revision}:${issueId}`;

/** @param {any} [io] */
const ioOf = (io) => io ?? { list: asAppListAppComments, marker: asAppCommentMarker, add: asAppAddMarkedComment, del: asAppDeleteComment };

/** Comments the app authored on this issue that carry this marker, oldest first. @param {any} io @param {string} issueId @param {string} marker */
async function marked(io, issueId, marker) {
  const mine = [];
  for (const c of (await io.list(issueId)).slice(0, 20)) if ((await io.marker(c.id)) === marker) mine.push(c);
  return mine.sort((a, b) => (a.created < b.created ? -1 : a.created > b.created ? 1 : Number(a.id) - Number(b.id)));
}

/**
 * Run one notification job.
 * @param {{store:any, io?:any, log?:(o:any)=>void}} deps
 * @param {{proposalId:string, revision:number, issueId:string}} payload @param {string} marker the job key
 */
export async function runNotify(deps, payload, marker) {
  const p = await deps.store.get('proposal', payload.proposalId);
  // Only while the revision it announces is still open for approval.
  if (!p || p.revision !== payload.revision || !['PENDING_APPROVAL', 'READY'].includes(p.state)) return { outcome: 'OBSOLETE' };
  const io = ioOf(deps.io);
  const before = await marked(io, payload.issueId, marker);
  if (before.length === 0) await io.add(payload.issueId, notifyAdf(), marker);
  // Reconcile duplicates (a retried job, or a post that succeeded but reported failure).
  const after = await marked(io, payload.issueId, marker);
  let removed = 0;
  for (const dup of after.slice(1)) if (await io.del(payload.issueId, dup.id)) removed++;
  deps.log?.({ event: 'notify', outcome: before.length ? 'ALREADY_POSTED' : 'POSTED', duplicatesRemoved: removed });
  return { outcome: before.length ? 'ALREADY_POSTED' : 'POSTED', duplicatesRemoved: removed };
}

/**
 * Which issue each approver's notification goes on: the Jira issue that holds a
 * commitment they own and that the proposal changes. Confluence-sourced commitments
 * get no comment (v1). At most 4 per proposal (A5 transaction budget).
 * @param {any[]} edits {cid}[] @param {Map<string, any>} details @param {string} proposerId
 */
export function notifyTargets(edits, details, proposerId) {
  const out = new Map();
  for (const e of edits) {
    const d = details.get(e.cid);
    const owner = d?.owner?.accountId;
    if (!owner || owner === proposerId) continue;
    let issueId = null;
    const m = /^j:(\d{1,18}):/.exec(e.cid);
    if (m) issueId = m[1];
    else if (e.cid.startsWith('jl:') && typeof d.subject?.to === 'string') issueId = /^e:(\d{1,18}):/.exec(d.subject.to)?.[1] ?? null;
    if (issueId && !out.has(issueId)) out.set(issueId, owner);
  }
  return [...out.keys()].slice(0, 4);
}

/**
 * Live check L16b (development harness only): the real comment API path, then cleanup.
 * Posts on the newest issue under a run-unique marker, re-runs (must not post again),
 * forces a duplicate and re-runs (must remove the newer one), then deletes every
 * comment it made. Returns ids and outcomes only.
 * @param {any} store a namespaced store @param {string} run @param {string} [issueKey] a test issue named by the developer
 */
export async function liveCommentCheck(store, run, issueKey) {
  const io = ioOf(undefined);
  const issueId = issueKey ? await asAppIssueIdForKey(issueKey) : await asAppNewestIssueId();
  if (!issueId) return { ok: false, reason: issueKey ? 'ISSUE_NOT_VISIBLE_TO_APP' : 'NO_ISSUE' };
  const proposalId = `prp:harness${run}`;
  await store.transact([{ op: 'set', entity: 'proposal', key: proposalId, value: { id: proposalId, revision: 1, state: 'PENDING_APPROVAL', stateVersion: 1 }, cond: [{ attr: 'stateVersion', op: 'notExists' }] }]);
  const marker = notifyKey(proposalId, 1, issueId);
  const payload = { proposalId, revision: 1, issueId };
  const out = { issueId, marker };
  try {
    out.first = await runNotify({ store }, payload, marker);
    out.second = await runNotify({ store }, payload, marker);
    out.afterTwoRuns = (await marked(io, issueId, marker)).length;
    await io.add(issueId, notifyAdf(), marker); // simulate a post that succeeded but was reported failed
    out.beforeReconcile = (await marked(io, issueId, marker)).length;
    out.third = await runNotify({ store }, payload, marker);
    out.afterReconcile = (await marked(io, issueId, marker)).length;
  } finally {
    let cleaned = 0;
    for (const c of await marked(io, issueId, marker)) if (await io.del(issueId, c.id)) cleaned++;
    out.cleaned = cleaned;
    out.left = (await marked(io, issueId, marker)).length;
  }
  out.ok = out.first?.outcome === 'POSTED' && out.second?.outcome === 'ALREADY_POSTED' && out.afterTwoRuns === 1
    && out.beforeReconcile === 2 && out.third?.duplicatesRemoved === 1 && out.afterReconcile === 1 && out.left === 0;
  return out;
}
