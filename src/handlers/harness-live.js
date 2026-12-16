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
  asAppSearchDiagnosis, asAppSearchIssues, asAppIssuesById, asAppDateFields, asAppCreateTestIssue, asAppLinkBlocks,
  asAppEditTestIssue, asAppAssign, asAppPeopleOf, asAppTestSpace, asAppCreateTestPage, asAppFieldHistory,
} from '../adapters/devsite.js';
import { asAppReadPages } from '../adapters/confluence.js';
import { asAppReadIssues } from '../adapters/jira.js';
import { createOracle } from '../authz/oracle.js';
import { discoverPreview, createScope } from '../services/discover.js';
import { scopeStatus, simulate } from '../services/status.js';
import { confirmReading, declareLever, markPromise } from '../services/commitments.js';
import { propose, approvalView, approve } from '../services/negotiation.js';
import { getReceipt } from '../services/receiptview.js';
import { refreshSources } from '../services/fingerprint.js';
import { revalidate } from '../services/revalidate.js';
import { applyToJira } from '../services/writeback.js';

/** Search diagnosis (why an app-side JQL search came back empty). @param {string} key */
export async function searchDiagnosis(key) {
  return { ok: true, ...(await asAppSearchDiagnosis(key)) };
}

/** The real development site, as the app. */
export const liveSite = () => ({
  createIssue: asAppCreateTestIssue, linkBlocks: asAppLinkBlocks, editIssue: asAppEditTestIssue, assign: asAppAssign, peopleOf: asAppPeopleOf,
  // Stubs until the Confluence test-data scopes are authorized (see adapters/devsite.js).
  testSpace: asAppTestSpace, createPage: asAppCreateTestPage, fieldHistory: asAppFieldHistory,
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
    note('discovery preview', preview?.counts.issues === 4 && preview.counts.commitments === 8 && preview.counts.needConfirmation === 2, { counts: preview?.counts, attention: preview?.attention?.length ?? null });
    const created = await createScope(deps, app, def);
    note('scope created', !!created.scopeId, { counts: created.counts });
    const scopeId = created.scopeId;
    const id = (/** @type {string} */ k) => String(key[k].id);
    const cid = {
      engEst: `j:${id('eng')}:est`, mktEst: `j:${id('mkt')}:est`, salesDue: `j:${id('sales')}:due`,
      release: preview.updates.find((/** @type {any} */ u) => u.commitment.kind === 'RELEASE')?.cid,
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
