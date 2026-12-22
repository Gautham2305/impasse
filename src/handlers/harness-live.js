// @ts-check
/**
 * Live tests against real development-site sources (dev harness only; registered
 * only when IMPASSE_DEV_HARNESS is set and absent from the production manifest).
 * Uses app-side reads and test-data writes from adapters/devsite.js; the boundary
 * test allows this one module and checks that only harness.js imports it.
 *
 * Identity: there is no signed-in user in the harness, so every step runs as the
 * app's own account (the creator and owner of the test data). Discovery and the
 * visibility oracle read the real Jira and Confluence sources AS THE APP; the
 * as-user path is exercised by the UI, Rovo and MCP (S2), not here.
 */
import {
  asAppSearchDiagnosis, asAppSearchIssues, asAppIssuesById, asAppDateFields, asAppCreateTestIssue, asAppLinkBlocks, asAppTransitions, asAppTransition, asAppEditState, asAppRecentPageIds, asAppProjectStyle,
  asAppEditTestIssue, asAppAssign, asAppPeopleOf, asAppTestSpace, asAppSpaceNamed, asAppCreateTestPage, asAppFieldHistory, asAppReadFields, asAppUpdateTestPage, asAppCreateDemoPage, asAppGivePage, asAppProjects,
} from '../adapters/devsite.js';
import { asAppReadPages } from '../adapters/confluence.js';
import { asAppReadIssues, asAppIssueIdForKey } from '../adapters/jira.js';
import { createOracle } from '../authz/oracle.js';
import { mapIssues, mapReadings, adfText } from '../domain/sourcemap.js';
import { compile } from '../domain/compile.js';
import { analyze } from '../domain/solver.js';
import { verifyCycle } from '../domain/verifier.js';
import { reference, dayOf } from '../../test/generalization/generate.js';
import { discoverPreview, createScope } from '../services/discover.js';
import { scopeStatus, simulate } from '../services/status.js';
import { confirmReading, declareLever, markPromise } from '../services/commitments.js';
import { propose, approvalView, approve } from '../services/negotiation.js';
import { getReceipt } from '../services/receiptview.js';
import { refreshSources } from '../services/fingerprint.js';
import { revalidate } from '../services/revalidate.js';
import { readHead } from '../store/ledger.js';
import { createMemoryStore } from '../store/memory.js';
import { applyToJira, LEASE_MS } from '../services/writeback.js';
import { outboxKey, writeBackStatus } from '../services/outbox.js';
import { sweep, runJob, onSourceHint } from '../services/worker.js';

/** Projects the app can see (read only). */
export const siteProjects = () => asAppProjects();

/** Search diagnosis (why an app-side JQL search came back empty). @param {string} key */
export async function searchDiagnosis(key) {
  return { ok: true, ...(await asAppSearchDiagnosis(key)) };
}

/** The real development site, as the app. */
export const liveSite = () => ({
  createIssue: asAppCreateTestIssue, recentPageIds: asAppRecentPageIds, projectStyle: asAppProjectStyle, transitions: asAppTransitions, transition: asAppTransition, editState: asAppEditState, linkBlocks: asAppLinkBlocks, editIssue: asAppEditTestIssue, assign: asAppAssign, peopleOf: asAppPeopleOf,
  // Stubs until the Confluence test-data scopes are authorized (see adapters/devsite.js).
  testSpace: asAppTestSpace, spaceNamed: asAppSpaceNamed, createPage: asAppCreateTestPage, fieldHistory: asAppFieldHistory, readFields: asAppReadFields, updatePage: asAppUpdateTestPage, createDemoPage: asAppCreateDemoPage, givePage: asAppGivePage,
  search: asAppSearchIssues, issuesById: asAppIssuesById, dateFields: asAppDateFields, readPages: asAppReadPages, readIssues: asAppReadIssues,
});

/**
 * Services wired to the site as the app's account (principal = app).
 * @param {any} store @param {any} site @param {string} app @param {(ms:number)=>Promise<void>} sleep
 */
function appDeps(store, site, app, sleep) {
  const only = (/** @type {string} */ p) => {
    if (p !== app) throw new Error('harness oracle answers only for the app account');
  };
  const oracle = createOracle({
    visibleIssues: async (p, ids) => (only(p), new Set((await site.issuesById(ids)).map((/** @type {any} */ i) => String(i.id)))),
    visiblePages: async (p, ids) => (only(p), new Set((await site.readPages(ids)).map((/** @type {any} */ x) => String(x.id)))),
    browsableProjects: async (p, keys) => (only(p), new Set(keys)),
  });
  const base = { store, now: () => Date.now(), sleep, readIssues: site.readIssues, readPages: site.readPages, log: () => {} };
  return {
    ...base,
    oracle,
    push: async () => {},
    jira: { asUserSearch: site.search, asUserDateFields: site.dateFields },
    confluence: { asUserReadPages: site.readPages },
    refreshSources: async (/** @type {string[]} */ cids) => {
      await refreshSources(base, cids);
    },
  };
}

/** @param {any} v */
const brief = (v) => ({
  feasibility: v.feasibility, headline: v.headline, gapDays: v.promise?.gapDays ?? null, promised: v.promise?.promised ?? null,
  earliestProvable: v.promise?.earliestProvable ?? null, dependsOnUnconfirmed: v.dependsOnUnconfirmed?.length ?? 0,
  proofs: (v.proofs ?? []).map((/** @type {any} */ p) => ({ deficitDays: p.deficitDays, cids: p.lines.map((/** @type {any} */ l) => l.commitmentId).filter(Boolean) })),
});

/**
 * Live L13: the Atlas journey on real Jira issues and a real Confluence page.
 * Creates labelled test data, then runs discovery → confirmation → contradiction →
 * levers → simulation → negotiation → approval → receipt → source change → BROKEN →
 * second resolution. Returns every step; stops at the first failed expectation.
 * @param {any} store an isolated namespace
 * @param {string} run @param {{projectKey:string, site?:any, sleep?:(ms:number)=>Promise<void>, searchWaitMs?:number}} o
 */
export async function l13Journey(store, run, o) {
  const site = o.site ?? liveSite();
  const sleep = o.sleep ?? ((/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms)));
  /** @type {any[]} */
  const steps = [];
  const label = `impasse-l13-${run}`;
  /** @param {string} step @param {boolean} ok @param {any} [data] */
  const note = (step, ok, data = {}) => {
    steps.push({ step, ok, ...data });
    if (!ok) throw Object.assign(new Error(step), { l13: true });
  };
  /** @type {Record<string, any>} */
  const key = {};
  try {
    // 1. Test data: four Jira issues, three "blocks" links, one Confluence page.
    const mk = async (/** @type {string} */ name, /** @type {any} */ f) => {
      const r = await site.createIssue({ projectKey: o.projectKey, summary: `L13 ${run} · Atlas · ${name}`, labels: ['impasse-l13', label], ...f });
      note(`create issue ${name}`, !r.error, r.error ? { error: r.error, key: r.key ?? null } : { key: r.key, autoAssigned: r.autoAssigned ?? null, unassign: r.unassign ?? null });
      return r;
    };
    key.eng = await mk('Engineering complete', { estimateDays: 12 });
    key.legal = await mk('Legal approval', {});
    key.mkt = await mk('Marketing launch prep', { estimateDays: 7 });
    key.sales = await mk('Launch', { duedate: '2027-02-01' });
    const people = await site.peopleOf(key.eng.key);
    const app = people.creator;
    note('app account is the creator and owner', !!app && people.creatorType === 'app' && people.reporter === app && !people.assignee, { creatorType: people.creatorType, reporterIsCreator: people.reporter === app, assigned: !!people.assignee, estimateSeconds: people.estimateSeconds });
    for (const [a, b] of [['eng', 'legal'], ['legal', 'mkt'], ['mkt', 'sales']]) {
      const l = await site.linkBlocks(key[a].key, key[b].key);
      note(`link ${a} blocks ${b}`, !l.error, l.error ? { error: l.error } : { orientation: l.orientation });
    }
    const space = await site.testSpace();
    note('test space', !!space, { spaceKey: space?.key ?? null });
    const page = await site.createPage(space.id, `Atlas legal review policy (L13 ${run})`, [
      `Impasse test data for live test L13, run ${run}. Safe to delete.`,
      `${key.eng.key} starts no earlier than 8 January 2027.`,
      `Legal approval requires a minimum of 10 calendar days after ${key.eng.key} is complete.`,
    ]);
    note('create page', !page.error, page.error ? { error: page.error } : { pageId: page.id, pageOwnerIsApp: page.ownerId === app });

    const deps = appDeps(store, site, app, sleep);
    const def = { name: `[Impasse test] Atlas L13 ${run}`, jql: `labels = "${label}" ORDER BY created ASC`, pages: [{ pageId: page.id, subjectKey: key.legal.key }] };

    // 2. Discovery (waits for the search index to include the new issues).
    /** @type {any} */
    let preview = null;
    for (let i = 0; i < Math.ceil((o.searchWaitMs ?? 60_000) / 5000); i++) {
      preview = await discoverPreview(deps, def);
      if (preview.counts.issues === 4) break;
      await sleep(5000);
    }
    // As-of facts: each of the 4 new issues is not started in Jira, so 4 more commitments.
    note('discovery preview', preview?.counts.issues === 4 && preview.counts.commitments - preview.counts.notDoneAsOf === 8 && preview.counts.notDoneAsOf === 4 && preview.counts.needConfirmation === 2, { counts: preview?.counts, attention: preview?.attention?.length ?? null });
    const created = await createScope(deps, app, def);
    note('scope created', !!created.scopeId, { counts: created.counts });
    const scopeId = created.scopeId;
    const id = (/** @type {string} */ k) => String(key[k].id);
    const cid = {
      engEst: `j:${id('eng')}:est`, mktEst: `j:${id('mkt')}:est`, salesDue: `j:${id('sales')}:due`,
      release: preview.updates.find((/** @type {any} */ u) => u.commitment.kind === 'RELEASE' && u.commitment.source?.type === 'text')?.cid,
      legal: preview.updates.find((/** @type {any} */ u) => u.commitment.source?.type === 'text' && u.commitment.kind === 'PRECEDENCE')?.cid,
      legalToMkt: preview.updates.find((/** @type {any} */ u) => u.commitment.source?.type === 'jira-link' && u.commitment.subject.from === `e:${id('legal')}:f`)?.cid,
    };
    note('discovered commitments mapped', Object.values(cid).every(Boolean), { kinds: preview.updates.map((/** @type {any} */ u) => `${u.commitment.kind}:${u.commitment.source?.type}`).sort() });

    // 3. Contradiction detection before confirmation: conditional on the two readings.
    let s = await scopeStatus(deps, app, scopeId);
    note('verdict before confirmation', s.verdict.feasibility === 'IMPOSSIBLE' && s.verdict.dependsOnUnconfirmed.length === 2, brief(s.verdict));

    // 4. Source confirmation by the page owner, promise marked by the Sales owner.
    for (const c of [cid.release, cid.legal]) {
      const r = await confirmReading(deps, app, { cid: c, decision: 'confirm' });
      note(`confirm reading ${c === cid.release ? 'release' : 'legal'}`, r.status === 'CONFIRMED');
    }
    await markPromise(deps, app, { cid: cid.salesDue, promise: true });
    s = await scopeStatus(deps, app, scopeId);
    const proofCids = s.verdict.proofs[0]?.lines.map((/** @type {any} */ l) => l.commitmentId).filter(Boolean) ?? [];
    note('contradiction: impossible by 5 days', s.verdict.feasibility === 'IMPOSSIBLE' && s.verdict.dependsOnUnconfirmed.length === 0 && s.verdict.promise?.gapDays === 5
      && [cid.release, cid.engEst, cid.legal, cid.mktEst, cid.salesDue].every((c) => proofCids.includes(c)), brief(s.verdict));

    // 5. Levers declared by their owners.
    await declareLever(deps, app, { cid: cid.legal, strength: 'NEGOTIABLE', flex: 3, cost: 1 });
    await declareLever(deps, app, { cid: cid.legalToMkt, strength: 'NEGOTIABLE', flex: 4, cost: 1 });
    await declareLever(deps, app, { cid: cid.salesDue, strength: 'NEGOTIABLE', flex: 7, cost: 3 });
    s = await scopeStatus(deps, app, scopeId);
    note('resolution options', s.options.length > 0, { options: s.options.map((/** @type {any} */ x) => ({ type: x.type, label: x.label, days: x.days ?? x.requiredDays ?? null, cost: x.cost ?? null })) });

    // 6. Simulation (caller-visible, nothing recorded).
    const sim = await simulate(deps, app, scopeId, { [cid.legal]: 3, [cid.legalToMkt]: 2 });
    note('simulation: Legal 10→7 and 2-day overlap holds', sim.feasibility === 'HOLDS' && sim.basis === 'caller_visible', { feasibility: sim.feasibility, headline: sim.headline });

    // 7. Negotiation, approval, authoritative accept against the live sources.
    const p = await propose(deps, app, { scopeId, changes: [{ op: 'edit', cid: cid.legal, value: 7 }, { op: 'edit', cid: cid.legalToMkt, value: -2 }], assumptions: ['L13 live test'] });
    note('proposal', p.state === 'PENDING_APPROVAL' && p.preview?.feasibility === 'HOLDS', { state: p.state, approvers: p.requiredApprovers.length });
    const view = await approvalView(deps, app, p.proposalId);
    const a = await approve(deps, app, { proposalId: p.proposalId, bindingHash: view.bindingHash, decision: 'approve' });
    note('approval and accept', a.state === 'ACCEPTED' && !!a.receiptId, { state: a.state, code: a.code ?? null, summary: a.summary ?? null, waitingFor: a.waitingFor ?? null });
    s = await scopeStatus(deps, app, scopeId);
    note('verdict after accept', s.verdict.feasibility === 'HOLDS', brief(s.verdict));

    // 8. Receipt verification (all five dimensions; export for the open verifier).
    let rc = await getReceipt(deps, app, a.receiptId);
    note('receipt valid', rc.valid === true, { status: rc.status, statusLine: rc.statusLine });
    steps.push({ step: 'receipt export', ok: true, export: rc.export });

    // 9. Source change in Jira: Engineering estimate 12 → 14 days, then sync from the source.
    const st = await site.editIssue(key.eng.key, { timetracking: { originalEstimate: '112h' } });
    note('edit Jira estimate 12→14', st === 204, { status: st });
    await deps.refreshSources([cid.engEst]);
    rc = await getReceipt(deps, app, a.receiptId);
    note('receipt stale after source change', rc.status.freshness === 'STALE' && rc.valid === false, { status: rc.status, statusLine: rc.statusLine });
    const rv = await revalidate(deps, a.receiptId);
    note('revalidation: broken with a new proof', rv.status === 'BROKEN' && (rv.proofCids ?? []).includes(cid.engEst), { status: rv.status, proofCids: rv.proofCids?.length ?? 0 });
    s = await scopeStatus(deps, app, scopeId);
    note('verdict impossible again', s.verdict.feasibility === 'IMPOSSIBLE', brief(s.verdict));

    // 10. Second resolution on the broken component (A1): Sales moves the promise by 2 days.
    const p2 = await propose(deps, app, { scopeId, changes: [{ op: 'edit', cid: cid.salesDue, value: '2027-02-03' }] });
    const v2 = await approvalView(deps, app, p2.proposalId);
    const a2 = await approve(deps, app, { proposalId: p2.proposalId, bindingHash: v2.bindingHash, decision: 'approve' });
    note('second resolution accepted', a2.state === 'ACCEPTED', { state: a2.state });
    const rc2 = await getReceipt(deps, app, a2.receiptId);
    const first = await store.get('receipt', a.receiptId);
    const second = await store.get('receipt', a2.receiptId);
    note('second receipt valid and chained', rc2.valid === true && second.body.prevReceiptHash === first.contentHash, { statusLine: rc2.statusLine, firstLifecycle: first.lifecycle });
    steps.push({ step: 'receipt export 2', ok: true, export: rc2.export });
    return { ok: true, run, keys: Object.fromEntries(Object.entries(key).map(([k, v]) => [k, v.key])), pageId: page.id, scopeId, steps };
  } catch (e) {
    if (!(/** @type {any} */ (e)?.l13)) steps.push({ step: 'exception', ok: false, error: String(/** @type {any} */ (e)?.code ?? '') + ' ' + String(/** @type {any} */ (e)?.message ?? e).slice(0, 300) });
    return { ok: false, run, keys: Object.fromEntries(Object.entries(key).map(([k, v]) => [k, v?.key])), steps };
  }
}

/**
 * L16 lock probe: which status of the test project makes an issue non-editable for
 * everyone (Jira workflow property jira.issue.editable=false)? Creates one labelled
 * issue, walks the offered transitions breadth-first (at most 12 moves) and records
 * Jira's own EDIT_ISSUES answer for the app's account in each status. Leaves the
 * issue in the first non-editable status found. Writes nothing else.
 * @param {string} run @param {{projectKey:string, site?:any}} o
 */
export async function l16LockProbe(run, o) {
  const site = o.site ?? liveSite();
  const label = `impasse-l16-${run}`;
  const steps = [];
  const made = await site.createIssue({ projectKey: o.projectKey, summary: `L16 ${run} · lock probe`, labels: ['impasse-l16', label] });
  if (made.error) return { ok: false, steps: [{ step: 'create probe issue', ok: false, error: made.error }] };
  const seen = new Set();
  let state = await site.editState(made.key);
  steps.push({ step: 'start', ok: true, ...state });
  seen.add(state.status);
  for (let moves = 0; moves < 12 && state.canEdit; moves++) {
    const next = (await site.transitions(made.key)).find((/** @type {any} */ t) => !seen.has(t.to));
    if (!next) break;
    const st = await site.transition(made.key, next.id);
    state = await site.editState(made.key);
    seen.add(next.to);
    steps.push({ step: `transition to ${next.to}`, ok: st === 204, httpStatus: st, ...state });
  }
  return { ok: !state.canEdit && state.canBrowse, key: made.key, lockedStatus: state.canEdit ? null : state.status, statusesTried: [...seen], steps };
}

/**
 * L16 preparation on the REAL ledger: two labelled Jira issues, a scope, a negotiable
 * due date owned by `assignee` (the developer, assigned in Jira), and a proposal by the
 * app that `assignee` must approve. The developer then approves in the Approvals inbox
 * (accept runs as them) and clicks "Apply to Jira" on the receipt. The harness never
 * approves on the developer's behalf. `assignee` is never logged or returned.
 * @param {any} store the production store (no namespace) @param {string} run
 * @param {{projectKey:string, assignee:string, site?:any, push?:(k:string)=>Promise<void>, sleep?:(ms:number)=>Promise<void>, searchWaitMs?:number}} o
 */
export async function l16Prepare(store, run, o) {
  const site = o.site ?? liveSite();
  const sleep = o.sleep ?? ((/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms)));
  /** @type {any[]} */
  const steps = [];
  const label = `impasse-l16-${run}`;
  const note = (/** @type {string} */ step, /** @type {boolean} */ ok, /** @type {any} */ data = {}) => {
    steps.push({ step, ok, ...data });
    if (!ok) throw Object.assign(new Error(step), { l13: true });
  };
  /** @type {Record<string, any>} */
  const key = {};
  try {
    if (!/^[0-9A-Za-z:_-]{10,128}$/.test(o.assignee ?? '')) note('assignee given', false);
    key.build = await site.createIssue({ projectKey: o.projectKey, summary: `L16 ${run} · Build`, labels: ['impasse-l16', label], estimateDays: 5 });
    note('create issue Build', !key.build.error, key.build.error ? { error: key.build.error, key: key.build.key ?? null } : { key: key.build.key, autoAssigned: key.build.autoAssigned ?? null });
    key.release = await site.createIssue({ projectKey: o.projectKey, summary: `L16 ${run} · Release (apply-to-Jira test)`, labels: ['impasse-l16', label], duedate: '2027-03-05' });
    note('create issue Release', !key.release.error, key.release.error ? { error: key.release.error, key: key.release.key ?? null } : { key: key.release.key, autoAssigned: key.release.autoAssigned ?? null });
    const l = await site.linkBlocks(key.build.key, key.release.key);
    note('link Build blocks Release', !l.error, l.error ? { error: l.error } : {});
    const people = await site.peopleOf(key.release.key);
    const app = people.creator;
    note('app account is the creator and owner', !!app && app !== o.assignee && people.reporter === app && !people.assignee, { reporterIsCreator: people.reporter === app, assigned: !!people.assignee });
    const deps = { ...appDeps(store, site, app, sleep), push: o.push ?? (async () => {}) };
    const def = { name: `[Impasse test] L16 apply-to-Jira ${run}`, jql: `labels = "${label}" ORDER BY created ASC`, pages: [] };
    /** @type {any} */
    let preview = null;
    for (let i = 0; i < Math.ceil((o.searchWaitMs ?? 60_000) / 5000); i++) {
      preview = await discoverPreview(deps, def);
      if (preview.counts.issues === 2) break;
      await sleep(5000);
    }
    note('discovery preview', preview?.counts.issues === 2, { counts: preview?.counts });
    const created = await createScope(deps, app, def);
    const due = `j:${key.release.id}:due`;
    await declareLever(deps, app, { cid: due, strength: 'NEGOTIABLE', flex: 10, cost: 1 });
    note('due date declared negotiable (owner: app)', true);
    const st = await site.assign(key.release.key, o.assignee);
    note('assign Release to the developer', st === 204, { status: st });
    await deps.refreshSources([due]);
    const d = await store.get('commitment', due);
    note('ownership moved to the developer; lever kept', d?.owner?.accountId === o.assignee && d?.strength === 'NEGOTIABLE' && d?.flex === 10, { strength: d?.strength, flex: d?.flex });
    const p = await propose(deps, app, { scopeId: created.scopeId, changes: [{ op: 'edit', cid: due, value: '2027-03-08' }], assumptions: ['L16 manual write-back test'] });
    note('proposal awaiting the developer', p.state === 'PENDING_APPROVAL' && p.requiredApprovers.length === 1 && p.requiredApprovers[0] === o.assignee && p.preview?.feasibility === 'HOLDS', { state: p.state, preview: p.preview?.feasibility });
    return { ok: true, run, keys: { build: key.build.key, release: key.release.key }, scopeId: created.scopeId, proposalId: p.proposalId, steps };
  } catch (e) {
    if (!(/** @type {any} */ (e)?.l13)) steps.push({ step: 'exception', ok: false, error: String(/** @type {any} */ (e)?.code ?? '') + ' ' + String(/** @type {any} */ (e)?.message ?? e).slice(0, 300) });
    return { ok: false, run, keys: Object.fromEntries(Object.entries(key).map(([k, v]) => [k, v?.key])), steps };
  }
}

/**
 * L16 read-back after the developer clicked "Apply to Jira". Reads Jira and the
 * real ledger; writes nothing to Jira. The source refresh is the same sync the
 * hourly sweep runs. The second apply goes through the real service on the live
 * outbox record with a Jira port that refuses every call, so "no second write"
 * is shown by the port never being reached. Account ids are compared, never returned.
 * @param {any} store the production store @param {{proposalId:string, issueKey:string, expected:string, site?:any, sleep?:(ms:number)=>Promise<void>}} o
 */
export async function l16Verify(store, o) {
  const site = o.site ?? liveSite();
  const sleep = o.sleep ?? ((/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms)));
  /** @type {any[]} */
  const steps = [];
  let ok = true;
  const note = (/** @type {string} */ step, /** @type {boolean} */ pass, /** @type {any} */ data = {}) => {
    steps.push({ step, ok: pass, ...data });
    ok = ok && pass;
  };
  try {
    const prop = await store.get('proposal', o.proposalId);
    note('proposal accepted', prop?.state === 'ACCEPTED' && !!prop.receiptId, { state: prop?.state ?? 'MISSING', receiptId: prop?.receiptId ?? null });
    if (!prop?.receiptId) return { ok: false, steps };
    const people = await site.peopleOf(o.issueKey);
    note('persisted due date read back', people.duedate === o.expected, { duedate: people.duedate, expected: o.expected });
    const history = await site.fieldHistory(o.issueKey, 'duedate');
    const writes = history.filter((/** @type {any} */ h) => h.to === o.expected);
    note('Jira history: one change to the agreed value, by the developer', writes.length === 1 && writes[0].authorId === people.assignee && writes[0].authorId !== people.creator,
      { changes: history.map((/** @type {any} */ h) => ({ at: h.at, from: h.from, to: h.to, authorType: h.authorType, byAssignee: h.authorId === people.assignee })) });

    const app = people.creator;
    const approver = prop.requiredApprovers[0];
    // The harness has no signed-in user: visibility is read as the app for both principals.
    const base = appDeps(store, site, app, sleep);
    const oracle = createOracle({
      visibleIssues: async (_p, ids) => new Set((await site.issuesById(ids)).map((/** @type {any} */ i) => String(i.id))),
      visiblePages: async (_p, ids) => new Set((await site.readPages(ids)).map((/** @type {any} */ x) => String(x.id))),
      browsableProjects: async (_p, keys) => new Set(keys),
    });
    const deps = { ...base, oracle };
    const view = () => getReceipt(deps, app, prop.receiptId);
    const before = await view();
    note('receipt write-back APPLIED', before.status.writeBack === 'APPLIED', { status: before.status, statusLine: before.statusLine, fields: before.writeBackFields });
    await base.refreshSources(before.commitments.map((/** @type {any} */ c) => c.id));
    const after = await view();
    note('receipt still current and valid after a source re-read', after.status.freshness === 'CURRENT' && after.valid === true, { status: after.status, statusLine: after.statusLine });

    let portCalls = 0;
    const refuse = async () => {
      portCalls += 1;
      throw new Error('no Jira call expected');
    };
    const again = await applyToJira({ ...deps, io: { canEdit: refuse, read: refuse, write: refuse } }, approver, { receiptId: prop.receiptId });
    const historyAfter = await site.fieldHistory(o.issueKey, 'duedate');
    note('second apply: APPLIED with no Jira call and no new history entry', again.writeBack === 'APPLIED' && portCalls === 0 && historyAfter.length === history.length,
      { writeBack: again.writeBack, fields: again.fields, portCalls, historyEntries: historyAfter.length });
  } catch (e) {
    note('exception', false, { error: String(/** @type {any} */ (e)?.code ?? '') + ' ' + String(/** @type {any} */ (e)?.message ?? e).slice(0, 300) });
  }
  return { ok, steps };
}

/**
 * L16 permission loss, read-back after the developer approved and clicked "Apply to Jira"
 * while unable to edit the issue (edit permission removed by a Jira admin). Expects: the
 * proposal accepted; the field's outbox record FORBIDDEN / NO_EDIT_PERMISSION, attempted
 * by the approver; the due date unchanged in Jira and no due-date change in its history;
 * the receipt not APPLIED. Reads only. Account ids are compared, never returned.
 * @param {any} store @param {{proposalId:string, issueKey:string, original:string, site?:any}} o
 */
export async function l16VerifyRefused(store, o) {
  const site = o.site ?? liveSite();
  /** @type {any[]} */
  const steps = [];
  let ok = true;
  const note = (/** @type {string} */ step, /** @type {boolean} */ pass, /** @type {any} */ data = {}) => {
    steps.push({ step, ok: pass, ...data });
    ok = ok && pass;
  };
  try {
    const prop = await store.get('proposal', o.proposalId);
    note('proposal accepted (approved by the developer)', prop?.state === 'ACCEPTED' && !!prop.receiptId, { state: prop?.state ?? 'MISSING' });
    if (!prop?.receiptId) return { ok: false, steps };
    const edit = prop.changes.find((/** @type {any} */ c) => c.op === 'edit');
    const rec = await store.get('outbox', outboxKey(prop.receiptId, edit.cid));
    note('apply attempted and refused: FORBIDDEN / NO_EDIT_PERMISSION, by the approver', rec?.state === 'FORBIDDEN' && rec?.reason === 'NO_EDIT_PERMISSION' && rec?.by === prop.requiredApprovers[0],
      { state: rec?.state ?? 'NO_ATTEMPT', reason: rec?.reason ?? null, attempts: rec?.attempts ?? 0, byApprover: rec?.by === prop.requiredApprovers[0] });
    const people = await site.peopleOf(o.issueKey);
    note('due date unchanged in Jira', people.duedate === o.original, { duedate: people.duedate, original: o.original });
    const history = await site.fieldHistory(o.issueKey, 'duedate');
    note('Jira history: no due-date change', history.length === 0, { changes: history.length });
    const st = await writeBackStatus(store, prop.receiptId, [edit.cid]);
    note('receipt write-back not APPLIED', st.writeBack !== 'APPLIED', { writeBack: st.writeBack });
  } catch (e) {
    note('exception', false, { error: String(/** @type {any} */ (e)?.code ?? '') + ' ' + String(/** @type {any} */ (e)?.message ?? e).slice(0, 300) });
  }
  return { ok, steps };
}

const DATE_RE = /\b(20\d\d-\d\d-\d\d|\d{1,2}\/\d{1,2}\/\d{2,4}|(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.? \d{1,2}(st|nd|rd|th)?|\d{1,2}(st|nd|rd|th)? (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*|Q[1-4] 20\d\d)\b/i;
const SCHEDULE_RE = /\b(deadline|due|no later than|not before|no earlier than|at least \d+ (business )?(days?|weeks?)|within \d+ (business )?(days?|weeks?)|before|after)\b/i;

/**
 * Unfamiliar live data: real issues and pages already on the site (not Impasse test data),
 * mapped and solved exactly as discovery does, then checked against the independent
 * reference schedule of the generalization suite (test/generalization/generate.js). Reads
 * only, as the app. Reports counts, verdicts and mismatches by issue key; for page text,
 * each candidate reading's kind, value and a short quote, for a human false-positive check.
 * @param {(o:any)=>void} out @param {string} run @param {{site?:any}} [o]
 */
export async function unfamiliarData(out, run, o = {}) {
  const site = o.site ?? liveSite();
  const fields = await site.dateFields();
  const startFieldId = fields.find((/** @type {any} */ f) => /^start date$/i.test(String(f.name)))?.id ?? null;
  const notTest = (/** @type {any} */ x) => !(x.fields?.labels ?? []).some((/** @type {string} */ l) => l.startsWith('impasse'));
  // Jira's search refuses unbounded JQL: every query here carries a condition.
  const RECENT = 'updated >= -3650d ORDER BY updated DESC';
  let recent = [];
  try {
    out({ check: 'live_unfamiliar_project_style', run, project: 'PLAT', ...(await site.projectStyle('PLAT')) });
  } catch (e) {
    out({ check: 'live_unfamiliar_project_style', run, error: String(/** @type {any} */ (e)?.message ?? e).slice(0, 120) });
  }
  try {
    recent = (await site.search(RECENT, ['labels', ...(startFieldId ? [startFieldId] : [])])).filter(notTest);
  } catch (e) {
    out({ check: 'live_unfamiliar_jira', run, sample: 'project discovery', error: String(/** @type {any} */ (e)?.message ?? e).slice(0, 200) });
  }
  const projects = [...new Set(recent.map((/** @type {any} */ x) => String(x.fields?.project?.key ?? '')))].filter((k) => /^[A-Z][A-Z0-9_]{0,19}$/.test(k)).slice(0, 8);
  /** @type {[string, string][]} */
  const samples = [
    ['recent, all projects', RECENT],
    ['with blocks links', 'issueLinkType in (blocks, "is blocked by") ORDER BY updated DESC'],
    ['with due dates', 'duedate is not EMPTY ORDER BY duedate ASC'],
    ['with estimates', 'originalEstimate is not EMPTY ORDER BY updated DESC'],
    ...projects.map((k) => /** @type {[string, string]} */ ([`project ${k}`, `project = "${k}" ORDER BY updated DESC`])),
  ];
  /** @type {Map<string,string>} */
  const allKeys = new Map();
  for (const [name, jql] of samples) {
    try {
      const issues = (await site.search(jql, ['labels', ...(startFieldId ? [startFieldId] : [])])).filter(notTest);
      for (const x of issues) allKeys.set(String(x.key), String(x.id));
      const t0 = Date.now();
      const m = mapIssues(issues, { startFieldId });
      const model = { events: m.events, commitments: m.updates.filter((/** @type {any} */ u) => !u.absent).map((/** @type {any} */ u) => ({ ...u.commitment, id: u.cid })) };
      const g = compile(model);
      const v = analyze(g);
      const ms = Date.now() - t0;
      const ref = reference(issues, startFieldId ?? '__none__');
      const lateRef = ref.ef ? issues.map((/** @type {any} */ x, /** @type {number} */ i) => (x.fields.duedate && /** @type {number[]} */ (ref.ef)[i] > dayOf(x.fields.duedate) ? x.key : null)).filter(Boolean) : null;
      const expected = !ref.ef ? 'IMPOSSIBLE' : lateRef?.length ? 'IMPOSSIBLE' : 'HOLDS';
      const proofsVerified = v.proofs.every((/** @type {any} */ p) => verifyCycle(g.edges, p.edges, p.deficit).ok);
      /** @type {string[]} */
      const earliestMismatch = [];
      if (expected === 'HOLDS' && v.feasibility === 'HOLDS' && ref.ef) {
        issues.forEach((/** @type {any} */ x, /** @type {number} */ i) => {
          const got = v.earliest?.get(`e:${x.id}:f`);
          if (got !== undefined && got !== /** @type {number[]} */ (ref.ef)[i]) earliestMismatch.push(String(x.key));
        });
      }
      const reasons = /** @type {Record<string, number>} */ ({});
      for (const r of m.invalid) reasons[r.reason] = (reasons[r.reason] ?? 0) + 1;
      const f = (/** @type {(x:any)=>boolean} */ p) => issues.filter(p).length;
      out({
        check: 'live_unfamiliar_jira', run, sample: name, issues: issues.length,
        projects: new Set(issues.map((/** @type {any} */ x) => x.fields?.project?.key)).size,
        withDue: f((x) => !!x.fields.duedate), withEstimate: f((x) => (x.fields.timeoriginalestimate ?? 0) > 0), withStart: startFieldId ? f((x) => !!x.fields[startFieldId]) : 0,
        blocksLinksInSample: ref.edges.length, commitments: model.commitments.length, invalid: m.invalid.length, invalidReasons: reasons,
        feasibility: v.feasibility, expected, verdictMatches: v.feasibility === expected, proofs: v.proofs.length, proofsVerified,
        earliestChecked: expected === 'HOLDS' && v.feasibility === 'HOLDS' ? issues.length : 0, earliestMismatch: earliestMismatch.slice(0, 10), earliestMismatchCount: earliestMismatch.length,
        lateByReference: (lateRef ?? []).slice(0, 10), mapSolveMs: ms,
      });
    } catch (e) {
      out({ check: 'live_unfamiliar_jira', run, sample: name, error: String(/** @type {any} */ (e)?.code ?? '') + ' ' + String(/** @type {any} */ (e)?.message ?? e).slice(0, 200) });
    }
  }
  // Confluence: the most recently modified real pages (not Impasse test pages).
  try {
    const ids = await site.recentPageIds(40);
    const pages = [];
    for (let i = 0; i < ids.length; i += 20) pages.push(...(await site.readPages(ids.slice(i, i + 20))));
    let n = 0;
    for (const page of pages) {
      if (/\[Impasse test\]|^L\d+ |Impasse/i.test(page.title)) continue;
      n += 1;
      const r = mapReadings({ ...page, subjectKey: null }, allKeys);
      const candidates = [...r.updates.map((/** @type {any} */ u) => ({ kind: u.commitment.kind, value: u.commitment.value, quote: u.commitment.source.quote, flags: u.commitment.flags ?? [], usable: true })),
        ...r.attention.map((/** @type {any} */ a) => ({ kind: a.kind, value: null, quote: a.quote, flags: a.flags, usable: false }))];
      // False-negative check: sentences that carry a date or a schedule word, which a human would read for rules.
      const text = adfText(page.adf);
      const sentences = text.split(/(?<=[.!?])\s+|\n+/).map((x) => x.trim()).filter(Boolean);
      const dated = sentences.filter((x) => DATE_RE.test(x));
      const worded = sentences.filter((x) => SCHEDULE_RE.test(x));
      out({ check: 'live_unfamiliar_page_text', run, page: page.id, sentences: sentences.length, withDate: dated.length, withScheduleWord: worded.length,
        datedExamples: dated.slice(0, 4).map((x) => x.slice(0, 120)), wordedExamples: worded.filter((x) => !DATE_RE.test(x)).slice(0, 3).map((x) => x.slice(0, 120)) });
      out({ check: 'live_unfamiliar_page', run, page: page.id, chars: JSON.stringify(page.adf ?? '').length, candidates: candidates.length, usable: candidates.filter((c) => c.usable).length,
        readings: candidates.slice(0, 8).map((c) => ({ kind: c.kind, value: c.value, flags: c.flags, quote: String(c.quote).slice(0, 110) })) });
    }
    out({ check: 'live_unfamiliar_pages', run, pagesRead: pages.length, pagesChecked: n });
  } catch (e) {
    out({ check: 'live_unfamiliar_pages', run, error: String(/** @type {any} */ (e)?.code ?? '') + ' ' + String(/** @type {any} */ (e)?.message ?? e).slice(0, 200) });
  }
}

/**
 * Shared setup for L5, L7 and L11: two labelled issues (Build blocks Release,
 * Release due 5 March), optionally a policy page, a scope, and a negotiable due date.
 * Everything is owned by the app account, which also approves its own proposals.
 * @param {any} store @param {string} run @param {string} tag
 * @param {{projectKey:string, site?:any, sleep?:(ms:number)=>Promise<void>, searchWaitMs?:number}} o
 * @param {boolean} [withPage]
 */
async function appScenario(store, run, tag, o, withPage = false) {
  const site = o.site ?? liveSite();
  const sleep = o.sleep ?? ((/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms)));
  /** @type {any[]} */
  const steps = [];
  let ok = true;
  const note = (/** @type {string} */ step, /** @type {boolean} */ pass, /** @type {any} */ data = {}) => {
    steps.push({ step, ok: pass, ...data });
    ok = ok && pass;
    if (!pass) throw Object.assign(new Error(step), { l13: true });
  };
  const label = `impasse-${tag}-${run}`;
  const make = async (/** @type {string} */ name, /** @type {any} */ f) => {
    const r = await site.createIssue({ projectKey: o.projectKey, summary: `${tag.toUpperCase()} ${run} · ${name}`, labels: [`impasse-${tag}`, label], ...f });
    note(`create issue ${name}`, !r.error, r.error ? { error: r.error } : { key: r.key });
    return r;
  };
  const run_ = async (/** @type {(ctx:any)=>Promise<void>} */ body) => {
    try {
      const build = await make('Build', { estimateDays: 5 });
      const release = await make('Release', { duedate: '2027-03-05' });
      const l = await site.linkBlocks(build.key, release.key);
      note('link Build blocks Release', !l.error, l.error ? { error: l.error } : {});
      const app = (await site.peopleOf(release.key)).creator;
      const deps = appDeps(store, site, app, sleep);
      /** @type {{pageId:string, subjectKey:string}[]} */
      let pages = [];
      let page = null;
      const paragraphs = (/** @type {number} */ days) => [
        `Impasse test data for live test ${tag.toUpperCase()}, run ${run}. Safe to delete.`,
        `${build.key} starts no earlier than 8 January 2027.`,
        `Release approval requires a minimum of ${days} calendar days after ${build.key} is complete.`,
      ];
      if (withPage) {
        const space = await site.testSpace();
        note('test space', !!space, { spaceKey: space?.key ?? null });
        page = await site.createPage(space.id, `Release policy (${tag} ${run})`, paragraphs(10));
        note('create page', !page.error, page.error ? { error: page.error } : { pageId: page.id });
        pages = [{ pageId: page.id, subjectKey: release.key }];
      }
      const def = { name: `[Impasse test] ${tag.toUpperCase()} ${run}`, jql: `labels = "${label}" ORDER BY created ASC`, pages };
      /** @type {any} */
      let preview = null;
      for (let i = 0; i < Math.ceil((o.searchWaitMs ?? 60_000) / 5000); i++) {
        preview = await discoverPreview(deps, def);
        if (preview.counts.issues === 2) break;
        await sleep(5000);
      }
      note('discovery preview', preview?.counts.issues === 2, { counts: preview?.counts });
      const created = await createScope(deps, app, def);
      const due = `j:${release.id}:due`;
      await declareLever(deps, app, { cid: due, strength: 'NEGOTIABLE', flex: 30, cost: 1 });
      const readings = preview.updates.filter((/** @type {any} */ u) => u.commitment.source?.type === 'text').map((/** @type {any} */ u) => u.cid);
      for (const c of readings) await confirmReading(deps, app, { cid: c, decision: 'confirm' });
      const propose_ = async (/** @type {string} */ value) => {
        const p = await propose(deps, app, { scopeId: created.scopeId, changes: [{ op: 'edit', cid: due, value }], assumptions: [`${tag} live test`] });
        const v = await approvalView(deps, app, p.proposalId);
        return { p, v };
      };
      await body({ site, deps, app, build, release, page, paragraphs, due, readings, scopeId: created.scopeId, propose: propose_, note });
    } catch (e) {
      if (!(/** @type {any} */ (e)?.l13)) steps.push({ step: 'exception', ok: (ok = false), error: String(/** @type {any} */ (e)?.code ?? '') + ' ' + String(/** @type {any} */ (e)?.message ?? e).slice(0, 300) });
    }
    return { ok, run, steps };
  };
  return run_;
}

/** Run the sweep once and every job it queued, as the deployed scheduler and consumer would. */
async function sweepOnce(/** @type {any} */ deps) {
  /** @type {string[]} */
  const queued = [];
  const push = async (/** @type {string} */ k) => {
    queued.push(k);
  };
  const summary = await sweep(deps, push);
  const results = [];
  for (const k of queued.slice(0, 20)) results.push(await runJob(deps, k, push));
  return { scheduled: summary.scheduled, jobs: results };
}

/**
 * L5: the source is edited after the accept-time fingerprint check and before the
 * commit. The receipt must not stay valid beyond one sweep.
 * @param {any} store an isolated namespace @param {string} run @param {Parameters<typeof appScenario>[3]} o
 */
export async function l5Race(store, run, o) {
  const scenario = await appScenario(store, run, 'l5', o);
  return scenario(async ({ site, deps, app, release, due, propose, note }) => {
    const { p, v } = await propose('2027-03-08');
    const real = deps.refreshSources;
    let edited = 0;
    const racing = {
      ...deps,
      refreshSources: async (/** @type {string[]} */ cids) => {
        await real(cids);
        if (edited === 0) edited = await site.editIssue(release.key, { duedate: '2027-03-12' });
      },
    };
    const a = await approve(racing, app, { proposalId: p.proposalId, bindingHash: v.bindingHash, decision: 'approve' });
    note('source edited between fingerprint check and commit', edited === 204, { status: edited });
    if (a.state !== 'ACCEPTED') {
      note('accept refused the raced change', true, { state: a.state, code: a.code ?? null });
      return;
    }
    const before = await getReceipt(deps, app, a.receiptId);
    note('accepted on the pre-edit source (the documented window)', true, { validBeforeSweep: before.valid });
    const s = await sweepOnce(deps);
    const after = await getReceipt(deps, app, a.receiptId);
    const d = await store.get('commitment', due);
    note('one sweep later the receipt is no longer valid', after.valid === false && after.status.freshness !== 'CURRENT', { status: after.status, statusLine: after.statusLine, scheduled: s.scheduled, sourceValueNow: d?.value });
  });
}

/**
 * L7: interrupted and ambiguous "Apply to Jira" writes on real Jira fields. The io
 * port is backed by the app (the as-user adapter is exercised by L16), with the
 * failure injected around a REAL write.
 * @param {any} store an isolated namespace @param {string} run @param {Parameters<typeof appScenario>[3]} o
 */
export async function l7Writeback(store, run, o) {
  const scenario = await appScenario(store, run, 'l7', o);
  return scenario(async ({ site, deps, app, release, due, propose, note }) => {
    let writes = 0;
    const read = (/** @type {string} */ id, /** @type {string[]} */ f) => site.readFields(id, f);
    const write = async (/** @type {string} */ id, /** @type {any} */ f) => {
      writes += 1;
      return (await site.editIssue(id, f)) === 204 ? 'OK' : 'AMBIGUOUS';
    };
    const good = { canEdit: async () => true, read, write };
    const agree = async (/** @type {string} */ value) => {
      await deps.refreshSources([due]);
      const { p, v } = await propose(value);
      const a = await approve(deps, app, { proposalId: p.proposalId, bindingHash: v.bindingHash, decision: 'approve' });
      note(`accept ${value}`, a.state === 'ACCEPTED', { state: a.state, code: a.code ?? null, summary: a.summary ?? null });
      return a.receiptId;
    };
    const jiraDue = async () => (await site.peopleOf(release.key)).duedate;
    const apply = (/** @type {any} */ io, /** @type {string} */ receiptId, later = 0) => applyToJira({ ...deps, now: () => Date.now() + later, io }, app, { receiptId });

    // (a) The write lands but the response is lost.
    let rc = await agree('2027-03-08');
    let r = await apply({ ...good, write: async (/** @type {string} */ id, /** @type {any} */ f) => (await write(id, f), 'AMBIGUOUS') }, rc);
    note('(a) ambiguous response resolved by read-back', r.fields[0]?.state === 'APPLIED' && r.fields[0]?.reason === 'CONFIRMED_BY_READ_BACK' && (await jiraDue()) === '2027-03-08' && writes === 1, { fields: r.fields, writes });

    // (b) The write lands and the read-back fails; a later click settles it without writing.
    rc = await agree('2027-03-09');
    let reads = 0;
    writes = 0;
    r = await apply({ ...good, read: async (/** @type {string} */ id, /** @type {string[]} */ f) => {
      if (++reads > 1) throw new Error('read-back lost');
      return read(id, f);
    } }, rc);
    const first = r.fields[0];
    r = await apply(good, rc);
    note('(b) failed read-back stays AMBIGUOUS, then APPLIED with no second write', first?.state === 'AMBIGUOUS' && r.fields[0]?.state === 'APPLIED' && writes === 1 && (await jiraDue()) === '2027-03-09', { first, second: r.fields[0], writes });

    // (c) The function dies right after the write, leaving the outbox claimed.
    rc = await agree('2027-03-10');
    writes = 0;
    let crashed = false;
    await apply({ ...good, write: async (/** @type {string} */ id, /** @type {any} */ f) => {
      await write(id, f);
      throw new Error('killed after write');
    } }, rc).catch(() => {
      crashed = true;
    });
    const held = await apply(good, rc);
    r = await apply(good, rc, LEASE_MS + 1000);
    note('(c) crash after write: held during the lease, then APPLIED with no second write', crashed && held.fields[0]?.state === 'APPLYING' && r.fields[0]?.state === 'APPLIED' && writes === 1, { held: held.fields[0], retried: r.fields[0], writes });

    // (d) Someone edits Jira after accept and before apply.
    rc = await agree('2027-03-11');
    writes = 0;
    const st = await site.editIssue(release.key, { duedate: '2027-04-01' });
    r = await apply(good, rc);
    note('(d) changed since accept: CONFLICT and the value is left alone', st === 204 && r.fields[0]?.state === 'CONFLICT' && writes === 0 && (await jiraDue()) === '2027-04-01', { fields: r.fields, writes });
  });
}

/**
 * L11: a page change that no event reports (app edits are ignored by the trigger)
 * is picked up by the hourly sweep. Also records whether merely opening the scope
 * picks it up.
 * @param {any} store an isolated namespace @param {string} run @param {Parameters<typeof appScenario>[3]} o
 */
export async function l11Fallback(store, run, o) {
  const scenario = await appScenario(store, run, 'l11', o, true);
  return scenario(async ({ site, deps, app, page, paragraphs, readings, scopeId, propose, note }) => {
    const reading = async () => (await readHead(store)).commitments.find((c) => c.kind === 'PRECEDENCE' && c.id.startsWith('t:page:') && c.status !== 'SOURCE_DELETED' && readings.length > 0);
    const { p, v } = await propose('2027-03-08');
    const a = await approve(deps, app, { proposalId: p.proposalId, bindingHash: v.bindingHash, decision: 'approve' });
    note('receipt covering the page reading', a.state === 'ACCEPTED' && (await reading())?.value === 10, { state: a.state, days: (await reading())?.value ?? null });
    const st = await site.updatePage(page.id, paragraphs(12));
    note('page edited 10 → 12 days', st.status === 200, st);
    await scopeStatus(deps, app, scopeId);
    note('opening the scope alone (poll-on-open)', true, { pickedUp: (await reading())?.value === 12 });
    const s = await sweepOnce(deps);
    const rc = await getReceipt(deps, app, a.receiptId);
    const now_ = await reading();
    const view = await scopeStatus(deps, app, scopeId);
    note('sweep records the reworded rule as an unconfirmed replacement', now_?.value === 12 && now_?.status === 'UNCONFIRMED' && rc.valid === false, { days: now_?.value ?? null, reading: now_?.status ?? null, status: rc.status, statusLine: rc.statusLine, scheduled: s.scheduled });
    note('scope view includes the replacement', JSON.stringify(view.verdict.dependsOnUnconfirmed).includes(String(now_?.id)), brief(view.verdict));
  });
}

/**
 * S7 / L3 fixture on the real ledger: visible PLAT issues whose chain runs through a
 * restricted issue and a policy page. Creates two scopes, both owned by the app: a full
 * one (restricted project and page) and a shared one over the PLAT issues only. The page
 * is restricted afterwards by a person (the app cannot set restrictions), unless `spaceName`
 * names an already private space that the app can see, in which case it goes there. Also records how
 * an id that does not exist is read by bulk fetch and by the earlier JQL form.
 * @param {any} store the production store @param {string} run
 * @param {{projectKey:string, restrictedKey:string, spaceName?:string, site?:any, sleep?:(ms:number)=>Promise<void>}} o
 */
export async function s7Prepare(store, run, o) {
  const site = o.site ?? liveSite();
  const sleep = o.sleep ?? ((/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms)));
  const idForKey = o.site?.idForKey ?? asAppIssueIdForKey;
  /** @type {any[]} */
  const steps = [];
  const label = `impasse-s7-${run}`;
  const note = (/** @type {string} */ step, /** @type {boolean} */ ok, /** @type {any} */ data = {}) => {
    steps.push({ step, ok, ...data });
    if (!ok) throw Object.assign(new Error(step), { l13: true });
  };
  try {
    const restrictedId = String((await idForKey(o.restrictedKey)) ?? '');
    note('app reads the restricted issue', !!restrictedId, { key: o.restrictedKey });
    // Looked up before anything is created, so a space the app cannot see leaves no test data behind.
    const space = o.spaceName ? await site.spaceNamed(o.spaceName) : await site.testSpace();
    note(o.spaceName ? 'app sees the private space' : 'test space', !!space, { spaceKey: space?.key ?? null });
    const read = await site.readIssues([restrictedId, '999999999']);
    note('bulk fetch omits a missing id', read.length === 1 && String(read[0].id) === restrictedId, { requested: 2, returned: read.length });
    note('restricted issue is a test fixture', /impasse[- ]test/i.test(String(read[0].fields?.summary ?? '')));
    let jql = 'accepted';
    try {
      jql = `returned ${(await site.search(`id in (${restrictedId},999999999)`)).length}`;
    } catch (e) {
      jql = `failed ${/** @type {any} */ (e)?.status ?? ''}`;
    }
    note('earlier JQL form with a missing id (recorded only)', true, { jql });

    const mk = async (/** @type {string} */ name, /** @type {any} */ f) => {
      const r = await site.createIssue({ projectKey: o.projectKey, summary: `S7 ${run} · ${name}`, labels: ['impasse-s7', label], ...f });
      note(`create issue ${name}`, !r.error, r.error ? { error: r.error } : { key: r.key, id: r.id });
      return r;
    };
    const build = await mk('Build (visible)', { estimateDays: 5 });
    const launch = await mk('Launch (visible)', { duedate: '2027-03-01' });
    for (const [a, b] of [[build.key, o.restrictedKey], [o.restrictedKey, launch.key]]) {
      const l = await site.linkBlocks(a, b);
      note(`link ${a} blocks ${b}`, !l.error, l.error ? { error: l.error } : {});
    }
    const page = await site.createPage(space.id, `S7 restricted policy (${run})`, [
      `Impasse test data for S7, run ${run}. Restrict this page. Safe to delete.`,
      `${build.key} starts no earlier than 8 January 2027.`,
      `Legal approval requires a minimum of 10 calendar days after ${build.key} is complete.`,
    ]);
    note('create page', !page.error, page.error ? { error: page.error } : { pageId: page.id });

    const app = (await site.peopleOf(build.key)).creator;
    const deps = appDeps(store, site, app, sleep);
    const make = async (/** @type {any} */ def, /** @type {number} */ issues) => {
      let preview = null;
      for (let i = 0; i < 12; i++) {
        preview = await discoverPreview(deps, def);
        if (preview.counts.issues === issues) break;
        await sleep(5000);
      }
      note(`discovery ${def.name}`, preview?.counts.issues === issues, { counts: preview?.counts });
      return { preview, created: await createScope(deps, app, def) };
    };
    const full = await make({ name: `[Impasse test] S7 full ${run}`, jql: `labels = "${label}" OR key = ${o.restrictedKey} ORDER BY created ASC`, pages: [{ pageId: page.id, subjectKey: o.restrictedKey }] }, 3);
    let confirmed = 0;
    for (const u of full.preview?.updates ?? []) {
      if (u.commitment.source?.type !== 'text') continue;
      await confirmReading(deps, app, { cid: u.cid, decision: 'confirm' });
      confirmed++;
    }
    note('page readings confirmed by the page owner (app)', confirmed === 2, { confirmed });
    const shared = await make({ name: `[Impasse test] S7 shared ${run}`, jql: `labels = "${label}" ORDER BY created ASC`, pages: [] }, 2);
    const status = await scopeStatus(deps, app, full.created.scopeId);
    note('full plan holds as the app', status.verdict.feasibility === 'HOLDS', brief(status.verdict));
    return { ok: true, run, fullScopeId: full.created.scopeId, sharedScopeId: shared.created.scopeId, pageId: page.id, keys: { build: build.key, launch: launch.key }, steps };
  } catch (e) {
    if (!(/** @type {any} */ (e)?.l13)) steps.push({ step: 'exception', ok: false, error: `${/** @type {any} */ (e)?.code ?? ''} ${String(/** @type {any} */ (e)?.message ?? e).slice(0, 200)}` });
    return { ok: false, run, steps };
  }
}

// ---- Atlas 2.0: the fictional company's launch, from real Jira items and a real Confluence page ----

const FICTION = 'Larkfield Software is a fictional company. This item is demonstration data for the Impasse app.';
/** @type {Record<string, any>} */
const ATLAS_ISSUES = {
  eng: { role: 'a', summary: 'Atlas 2.0: complete the release candidate', estimateDays: 12, startDate: '2027-01-08', description: [FICTION, 'Engineering finishes the Atlas 2.0 release candidate: storage migration, access controls and the performance fixes agreed with support.', 'Work starts on 8 January 2027, when the platform team returns from the storage migration, and is estimated at 12 days.'] },
  legal: { role: 'a', summary: 'Atlas 2.0: legal review of terms and open-source licences', description: [FICTION, 'Legal reviews the customer terms, the data processing addendum and the open-source licences of the finished release candidate.', 'The minimum review period is set by the legal review policy page in Confluence.'] },
  mkt: { role: 'b', summary: 'Atlas 2.0: launch campaign and customer announcement', estimateDays: 7, description: [FICTION, 'Marketing prepares the launch page, the customer email and the press note, using the claims that Legal has approved. Estimated at 7 days.', 'Marketing normally waits for Legal to finish. It accepts an overlap of up to four days, for work that does not depend on the final wording.'] },
  launch: { role: 'a', summary: 'Atlas 2.0: general availability for customers', duedate: '2027-02-01', description: [FICTION, 'Sales has promised customers that Atlas 2.0 will be available on 1 February 2027.', 'The date can move only if Sales agrees it with the customers concerned.'] },
  docs: { role: 'b', summary: 'Atlas 2.0: administrator and upgrade guides', estimateDays: 5, duedate: '2027-01-28', description: [FICTION, 'Documentation updates the administrator guide and the upgrade guide once the release candidate is complete. Estimated at 5 days.', 'The guides are due on 28 January 2027, so that support can prepare.'] },
};
const ATLAS_LINKS = [['eng', 'legal'], ['legal', 'mkt'], ['mkt', 'launch'], ['eng', 'docs']];
const FIXTURE_ACCOUNT = /^[0-9A-Za-z:_-]{10,128}$/;

/** The legal review policy. Exactly one sentence states a rule Impasse reads. @param {string} engKey */
const atlasPolicy = (engKey) => [
  { p: FICTION },
  { h: 'Purpose' },
  { p: 'This policy sets how long Legal needs to review a major product release.' },
  { h: 'Review period for Atlas 2.0' },
  { p: `Legal approval requires a minimum of 10 calendar days after ${engKey} is complete.` },
  { p: 'The period covers the customer terms, the data processing addendum and the open-source licences.' },
  { h: 'Shortening the period' },
  { p: 'Legal may shorten the review by up to three days when the launch team asks for it and accepts a reduced licence sample. Only Legal can agree to this.' },
];

/** The Sales policy of the cross-department take: one more rule, in slack. @param {string} docsKey */
const salesPolicy = (docsKey) => [
  { p: FICTION },
  { h: 'Purpose' },
  { p: 'This policy sets what Sales needs before a customer goes live.' },
  { h: 'Handover for Orion 3.1' },
  { p: `Customer go-live requires a minimum of 2 calendar days after ${docsKey} is complete.` },
  { p: 'The time is used to walk the customer administrators through the guides.' },
];

/** The cross-department take tells its own story, so it is never confused with the demo takes. @param {string} s */
const orion = (s) => s.replaceAll('Atlas 2.0', 'Orion 3.1').replace('Sales has promised customers that Orion 3.1 will be available on 1 February 2027.', 'Sales has promised Meridian Bank, a fictional customer, that Orion 3.1 will be live on 1 February 2027.').replace(': general availability for customers', ': Meridian Bank go-live');

/** Confirm, mark and declare as each owner would. @param {any} deps @param {string} app @param {any} cid */
async function atlasDeclare(deps, app, cid) {
  await confirmReading(deps, app, { cid: cid.legal, decision: 'confirm' });
  if (cid.sales) await confirmReading(deps, app, { cid: cid.sales, decision: 'confirm' });
  await markPromise(deps, app, { cid: cid.launch, promise: true });
  await declareLever(deps, app, { cid: cid.legal, strength: 'NEGOTIABLE', flex: 3, cost: 1 });
  await declareLever(deps, app, { cid: cid.overlap, strength: 'NEGOTIABLE', flex: 4, cost: 1 });
  await declareLever(deps, app, { cid: cid.launch, strength: 'NEGOTIABLE', flex: 7, cost: 3 });
}

/**
 * Create one take of the Atlas 2.0 launch. Idempotent: what a take has made is recorded
 * after every step, so a repeat run creates nothing twice and an interrupted one resumes.
 * The expected figures are computed by the real services in a throwaway in-memory ledger.
 *
 * `sources` stops at Jira and Confluence: people discover, confirm and declare in the UI.
 * `ready` also records the analysis, confirmation and flexibility in the site's ledger
 * WHILE THE APP OWNS THE SOURCES (its journal says so), then hands the sources over.
 * Account ids are compared and assigned, never returned.
 * With `projects` (one key per item) the take spans departments' own projects and has two policies.
 * @param {any} store @param {{take:string, mode:'sources'|'ready', projectKey:string, projects?:Record<string,string>|null, a:string, b?:string|null, site?:any, sleep?:(ms:number)=>Promise<void>, searchWaitMs?:number}} o
 */
export async function atlasPrepare(store, o) {
  const site = o.site ?? liveSite();
  const sleep = o.sleep ?? ((/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms)));
  /** @type {any[]} */
  const steps = [];
  const note = (/** @type {string} */ step, /** @type {boolean} */ ok, /** @type {any} */ data = {}) => {
    steps.push({ step, ok, ...data });
    if (!ok) throw Object.assign(new Error(step), { l13: true });
  };
  const recordKey = `fixture:atlas2:${o.take}`;
  const dept = o.projects ?? null;
  const tell = dept ? orion : (/** @type {string} */ s) => s;
  const label = `${dept ? 'orion-3-1' : 'atlas-2-0'}-${o.take}`;
  /** @type {any} */
  let rec = (await store.get('settings', recordKey)) ?? { version: 0, mode: o.mode, issues: {}, links: {}, pageId: null, scopeId: null, handedOver: false };
  const save = async (/** @type {any} */ patch) => {
    const next = { ...rec, ...patch, version: rec.version + 1 };
    await store.transact([{ op: 'set', entity: 'settings', key: recordKey, value: next, cond: rec.version ? [{ attr: 'version', op: 'equalTo', value: rec.version }] : [{ attr: 'version', op: 'notExists' }] }]);
    rec = next;
  };
  const summary = (/** @type {boolean} */ ok) => ({ ok, take: o.take, mode: rec.mode, label, keys: Object.fromEntries(Object.entries(rec.issues).map(([k, v]) => [k, /** @type {any} */ (v).key])), pageId: rec.pageId, scopeId: rec.scopeId, handedOver: rec.handedOver, steps });
  try {
    note('take and accounts', /^[a-z0-9]{1,12}$/.test(o.take) && FIXTURE_ACCOUNT.test(o.a ?? '') && (!o.b || (FIXTURE_ACCOUNT.test(o.b) && o.b !== o.a)), { secondAccount: !!o.b });
    note('one project per department', !dept || (Object.keys(ATLAS_ISSUES).every((k) => /^[A-Z][A-Z0-9_]{0,19}$/.test(dept[k] ?? '')) && new Set(['eng', 'legal', 'mkt', 'launch'].map((k) => dept[k])).size === 4), { projects: dept });
    note('mode matches the recorded take', rec.mode === o.mode, { mode: rec.mode });
    if (rec.handedOver) {
      note('already prepared, nothing changed', true);
      return summary(true);
    }
    const space = await site.testSpace();
    note('space', !!space, { spaceKey: space?.key ?? null });
    await save({}); // claims the take before anything is created
    const startField = (await site.dateFields()).find((/** @type {any} */ f) => /^start date$/i.test(f.name))?.id ?? null;
    note('Jira has a Start date field', !!startField);
    for (const [k, { role: _role, startDate, ...f }] of Object.entries(ATLAS_ISSUES)) {
      if (!rec.issues[k]) {
        const r = await site.createIssue({ projectKey: dept?.[k] ?? o.projectKey, labels: [dept ? 'orion-3-1' : 'atlas-2-0', label], ...f, summary: tell(f.summary), description: f.description.map(tell) });
        if (r.key) await save({ issues: { ...rec.issues, [k]: { id: r.id, key: r.key } } });
        note(`create ${k}`, !r.error, r.error ? { error: r.error } : { key: r.key });
      }
      if (startDate) {
        const st = await site.editIssue(rec.issues[k].key, { [startField]: startDate });
        note(`start date on ${k}`, st === 204, { status: st });
      }
    }
    for (const [x, y] of ATLAS_LINKS) {
      if (rec.links[`${x}-${y}`]) continue;
      const l = await site.linkBlocks(rec.issues[x].key, rec.issues[y].key);
      note(`link ${x} blocks ${y}`, !l.error, l.error ? { error: l.error } : {});
      await save({ links: { ...rec.links, [`${x}-${y}`]: l.linkId } });
    }
    if (!rec.pageId) {
      const p = await site.createDemoPage(space.id, tell(`Atlas 2.0 legal review policy${o.take === 'a' ? '' : ` (${o.take})`}`), atlasPolicy(rec.issues.eng.key).map((/** @type {any} */ b) => Object.fromEntries(Object.entries(b).map(([t, v]) => [t, tell(v)]))));
      note('create policy page', !p.error, p.error ? { error: p.error } : { pageId: p.id });
      await save({ pageId: p.id });
    }
    if (dept && !rec.salesPageId) {
      const p = await site.createDemoPage(space.id, `Orion 3.1 customer handover policy (${o.take})`, salesPolicy(rec.issues.docs.key));
      note('create Sales policy page', !p.error, p.error ? { error: p.error } : { pageId: p.id });
      await save({ salesPageId: p.id });
    }

    const app = (await site.peopleOf(rec.issues.eng.key)).creator;
    const def = { name: dept ? `Orion 3.1 rollout for Meridian Bank${o.take === 'dept' ? '' : ` (${o.take})`}` : `Atlas 2.0 product launch${o.take === 'a' ? '' : ` (${o.take})`}`, jql: `labels = "${label}" ORDER BY created ASC`, pages: [{ pageId: rec.pageId, subjectKey: rec.issues.legal.key }, ...(dept ? [{ pageId: rec.salesPageId, subjectKey: rec.issues.launch.key }] : [])] };
    const mem = createMemoryStore();
    const trial = appDeps(mem, site, app, sleep);
    /** @type {any} */
    let preview = null;
    for (let i = 0; i < Math.ceil((o.searchWaitMs ?? 90_000) / 5000); i++) {
      preview = await discoverPreview(trial, def);
      if (preview.counts.issues === 5) break;
      await sleep(5000);
    }
    note('discovery finds five items and the rules to confirm', preview?.counts.issues === 5 && preview.counts.needConfirmation === (dept ? 2 : 1), { counts: preview?.counts });
    const cid = {
      legal: preview.updates.find((/** @type {any} */ u) => u.commitment.source?.type === 'text' && u.commitment.subject.to === `e:${rec.issues.legal.id}:f`)?.cid,
      ...(dept ? { sales: preview.updates.find((/** @type {any} */ u) => u.commitment.source?.type === 'text' && u.commitment.subject.from === `e:${rec.issues.docs.id}:f`)?.cid } : {}),
      overlap: preview.updates.find((/** @type {any} */ u) => u.commitment.source?.type === 'jira-link' && u.commitment.subject.from === `e:${rec.issues.legal.id}:f`)?.cid,
      launch: `j:${rec.issues.launch.id}:due`,
    };
    note('commitment ids', Object.values(cid).every(Boolean), { cid });

    // The figures, from the real services on the real sources, in memory only.
    const t = (await createScope(trial, app, def)).scopeId;
    await atlasDeclare(trial, app, cid);
    const base = (await scopeStatus(trial, app, t)).verdict;
    note('baseline: 5 days short, earliest 6 February', base.feasibility === 'IMPOSSIBLE' && base.promise?.gapDays === 5 && String(base.promise.earliestProvable).endsWith('Feb 6, 2027'), { gapDays: base.promise?.gapDays, earliest: base.promise?.earliestProvable });
    for (const [name, relax, gap] of /** @type {[string, Record<string, number>, number][]} */ ([
      ['Legal alone', { [cid.legal]: 3 }, 2], ['overlap alone', { [cid.overlap]: 4 }, 1],
      ['Legal 3 and overlap 2', { [cid.legal]: 3, [cid.overlap]: 2 }, 0], ['launch moved 5 days', { [cid.launch]: 5 }, 0],
    ])) {
      const r = await simulate(trial, app, t, relax);
      note(`simulate ${name}`, gap ? r.feasibility === 'IMPOSSIBLE' && r.promise?.gapDays === gap : r.feasibility === 'HOLDS', { feasibility: r.feasibility, gapDays: r.promise?.gapDays ?? 0 });
    }

    const live = appDeps(store, site, app, sleep);
    if (rec.mode === 'ready') {
      if (!rec.scopeId) await save({ scopeId: (await createScope(live, app, def)).scopeId });
      await atlasDeclare(live, app, cid);
      const v = (await scopeStatus(live, app, rec.scopeId)).verdict;
      note('recorded analysis: 5 days short', v.feasibility === 'IMPOSSIBLE' && v.promise?.gapDays === 5, { gapDays: v.promise?.gapDays });
    }

    // Real accounts take over the sources, and with them the right to decide.
    /** @type {Record<string, string>} */
    const holder = {};
    for (const [k, { role }] of Object.entries(ATLAS_ISSUES)) {
      let who = role === 'b' && o.b ? 'b' : 'a';
      let st = await site.assign(rec.issues[k].key, who === 'b' ? o.b : o.a);
      if (st !== 204 && who === 'b') {
        who = 'a';
        st = await site.assign(rec.issues[k].key, o.a);
      }
      holder[k] = who;
      note(`assign ${k}`, st === 204, { status: st, account: who });
    }
    const g = await site.givePage(rec.pageId, o.a);
    note('policy page handed to account A', g.owned, { status: g.status });
    if (dept) {
      const s = await site.givePage(rec.salesPageId, o.a);
      note('Sales policy page handed to account A', s.owned, { status: s.status });
    }
    if (rec.mode === 'ready') {
      await live.refreshSources(Object.values(cid));
      const want = { legal: o.a, overlap: holder.mkt === 'b' ? o.b : o.a, launch: o.a };
      for (const [k, id] of Object.entries(cid)) {
        if (k === 'sales') continue; // fixed rule, nothing declared on it
        const d = await store.get('commitment', id);
        note(`${k}: owner moved, flexibility kept`, d?.owner?.accountId === want[/** @type {keyof typeof want} */ (k)] && d?.strength === 'NEGOTIABLE' && d?.status === 'CONFIRMED', { flex: d?.flex });
      }
    }
    await save({ handedOver: true });
    return summary(true);
  } catch (e) {
    if (!(/** @type {any} */ (e)?.l13)) steps.push({ step: 'exception', ok: false, error: String(/** @type {any} */ (e)?.code ?? '') + ' ' + String(/** @type {any} */ (e)?.message ?? e).slice(0, 300) });
    return summary(false);
  }
}

/**
 * A source change on the cross-department take only: Engineering's estimate in Jira, then the
 * same hint a Jira event gives (the app's own edits raise no event: ignoreSelf). From there the
 * normal queue, worker and revalidation run. Refuses any take that is not cross-department.
 * @param {any} store @param {{take:string, days:number, push:any, site?:any}} o
 */
export async function deptChange(store, o) {
  const site = o.site ?? liveSite();
  const rec = await store.get('settings', `fixture:atlas2:${o.take}`);
  if (!rec?.salesPageId || !(o.days >= 1 && o.days <= 60)) return { ok: false, error: 'NOT_A_CROSS_DEPARTMENT_TAKE' };
  const status = await site.editIssue(rec.issues.eng.key, { timetracking: { originalEstimate: `${o.days * 8}h` } });
  const hint = status === 204 ? await onSourceHint({ store, now: () => Date.now(), log: () => {} }, { anchor: `i:${rec.issues.eng.id}`, version: Date.now() }, o.push) : null;
  return { ok: status === 204 && !!hint && !('ignored' in hint), key: rec.issues.eng.key, days: o.days, status };
}
