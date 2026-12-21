// The live L13 journey (handlers/harness-live.js) against a simulated Jira + Confluence
// site. This checks the journey's own logic; it is not evidence about the real site.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryStore } from '../src/store/memory.js';
import { l13Journey, l16Prepare, l16Verify, l16VerifyRefused, l5Race, l7Writeback, l11Fallback } from '../src/handlers/harness-live.js';
import { applyToJira } from '../src/services/writeback.js';
import { approvalView, approve } from '../src/services/negotiation.js';
import { createOracle } from '../src/authz/oracle.js';

const APP = 'app-account';

export function fakeSite({ searchLagCalls = 1 } = {}) {
  let nextId = 70000;
  let nextLink = 900;
  const issues = new Map(); // key → {id, key, fields}
  const pages = new Map();
  let searches = 0;
  const byId = (id) => [...issues.values()].find((i) => i.id === String(id));
  const touch = (i) => (i.fields.updated = new Date(Date.now() + (nextId += 1)).toISOString());
  return {
    issues,
    pages,
    createIssue: async ({ projectKey, summary, labels, duedate, estimateDays }) => {
      const id = String(++nextId);
      const key = `${projectKey}-${id}`;
      issues.set(key, { id, key, fields: { summary: `[Impasse test] ${summary}`, labels: ['impasse-test', ...labels], duedate: duedate ?? null, timeoriginalestimate: estimateDays ? estimateDays * 28800 : null, issuelinks: [], reporter: { accountId: APP }, assignee: null, project: { key: projectKey, name: 'Platform' }, status: { name: 'To Do', statusCategory: { key: 'new' } }, updated: new Date().toISOString() } });
      return { id, key };
    },
    peopleOf: async (key) => ({ assignee: issues.get(key).fields.assignee?.accountId ?? null, creator: APP, creatorType: 'app', reporter: APP, reporterType: 'app', estimateSeconds: issues.get(key).fields.timeoriginalestimate, duedate: issues.get(key).fields.duedate }),
    linkBlocks: async (a, b) => {
      const id = String(++nextLink);
      const A = issues.get(a);
      const B = issues.get(b);
      A.fields.issuelinks.push({ id, type: { name: 'Blocks' }, outwardIssue: { id: B.id, key: B.key } });
      B.fields.issuelinks.push({ id, type: { name: 'Blocks' }, inwardIssue: { id: A.id, key: A.key } });
      touch(A);
      touch(B);
      return { linkId: id, orientation: 'fake' };
    },
    editIssue: async (key, fields) => {
      const i = issues.get(key) ?? byId(key);
      if (fields.timetracking) i.fields.timeoriginalestimate = parseInt(fields.timetracking.originalEstimate, 10) * 3600;
      if (fields.duedate) i.fields.duedate = fields.duedate;
      touch(i);
      return 204;
    },
    assign: async (key, accountId) => {
      const i = issues.get(key);
      i.fields.assignee = { accountId };
      touch(i);
      return 204;
    },
    testSpace: async () => ({ id: '1', key: 'TEST' }),
    createPage: async (_space, title, paragraphs) => {
      const id = String(5000 + pages.size);
      pages.set(id, { id, title, version: 1, status: 'current', ownerId: APP, adf: { type: 'doc', version: 1, content: paragraphs.map((t) => ({ type: 'paragraph', content: [{ type: 'text', text: t }] })) } });
      return { id, version: 1, ownerId: APP };
    },
    search: async (jql) => {
      searches++;
      if (searches <= searchLagCalls) return []; // search index lag
      const label = /labels = "([^"]+)"/.exec(jql)?.[1];
      return [...issues.values()].filter((i) => i.fields.labels.includes(label)).map((i) => structuredClone(i));
    },
    issuesById: async (ids) => ids.map(byId).filter(Boolean).map((i) => structuredClone(i)),
    readIssues: async (ids) => ids.map(byId).filter(Boolean).map((i) => structuredClone(i)),
    dateFields: async () => [],
    readFields: async (id) => structuredClone(byId(id).fields),
    updatePage: async (id, paragraphs) => {
      const p = pages.get(String(id));
      p.version += 1;
      p.adf = { type: 'doc', version: 1, content: paragraphs.map((t) => ({ type: 'paragraph', content: [{ type: 'text', text: t }] })) };
      return { status: 200 };
    },
    readPages: async (ids) => ids.map((id) => pages.get(String(id))).filter(Boolean).map((p) => structuredClone(p)),
  };
}

test('L13 journey runs end to end on a simulated site (logic check only)', async () => {
  const site = fakeSite();
  const r = await l13Journey(createMemoryStore(), 'test1', { projectKey: 'PLAT', site, sleep: async () => {}, searchWaitMs: 20_000 });
  const failed = r.steps.find((s) => !s.ok);
  assert.equal(r.ok, true, JSON.stringify(failed ?? r.steps.slice(-2), null, 1));
  const names = r.steps.map((s) => s.step);
  for (const s of ['discovery preview', 'verdict before confirmation', 'contradiction: impossible by 5 days', 'simulation: Legal 10→7 and 2-day overlap holds', 'approval and accept', 'receipt valid', 'receipt stale after source change', 'revalidation: broken with a new proof', 'second receipt valid and chained']) {
    assert.ok(names.includes(s), s);
  }
  const contradiction = r.steps.find((s) => s.step === 'contradiction: impossible by 5 days');
  assert.match(JSON.stringify(contradiction.earliestProvable), /2027-02-06|Feb 6/);
  assert.equal(contradiction.gapDays, 5);
});

test('L13 journey stops at the first failed expectation and reports it', async () => {
  const site = fakeSite();
  site.createPage = async () => ({ error: { status: 403, message: 'no permission' } });
  const r = await l13Journey(createMemoryStore(), 'test2', { projectKey: 'PLAT', site, sleep: async () => {} });
  assert.equal(r.ok, false);
  assert.deepEqual(r.steps.at(-1), { step: 'create page', ok: false, error: { status: 403, message: 'no permission' } });
});

test('L16 preparation leaves a proposal only the developer can approve (logic check only)', async () => {
  const site = fakeSite();
  const store = createMemoryStore();
  const pushed = [];
  const r = await l16Prepare(store, 'test3', { projectKey: 'PLAT', assignee: 'dev-account-0001', site, sleep: async () => {}, push: async (k) => { pushed.push(k); } });
  assert.equal(r.ok, true, JSON.stringify(r.steps.at(-1)));
  assert.equal(pushed.length, 1, 'one approval notification queued');
  assert.ok(!JSON.stringify(r).includes('dev-account-0001'), 'the developer account id is never returned');
  // The app cannot approve it; the developer can, and acceptance follows.
  const seeAll = createOracle({ visibleIssues: async (_p, ids) => new Set(ids), visiblePages: async (_p, ids) => new Set(ids), browsableProjects: async (_p, k) => new Set(k) });
  const base = { store, oracle: seeAll, now: () => Date.now(), sleep: async () => {}, readIssues: site.readIssues, readPages: site.readPages };
  await assert.rejects(approve(base, 'app-account', { proposalId: r.proposalId, bindingHash: 'x', decision: 'approve' }), (e) => e.code === 'FORBIDDEN');
  const v = await approvalView(base, 'dev-account-0001', r.proposalId);
  const a = await approve(base, 'dev-account-0001', { proposalId: r.proposalId, bindingHash: v.bindingHash, decision: 'approve' });
  assert.equal(a.state, 'ACCEPTED');
});

test('L16 read-back: passes after a user apply, and fails when Jira does not hold the value (logic check only)', async () => {
  const site = fakeSite();
  const store = createMemoryStore();
  const dev = 'dev-account-0001';
  const prep = await l16Prepare(store, 'test4', { projectKey: 'PLAT', assignee: dev, site, sleep: async () => {} });
  const seeAll = createOracle({ visibleIssues: async (_p, ids) => new Set(ids), visiblePages: async (_p, ids) => new Set(ids), browsableProjects: async (_p, k) => new Set(k) });
  const base = { store, oracle: seeAll, now: () => Date.now(), sleep: async () => {}, readIssues: site.readIssues, readPages: site.readPages };
  const v = await approvalView(base, dev, prep.proposalId);
  const a = await approve(base, dev, { proposalId: prep.proposalId, bindingHash: v.bindingHash, decision: 'approve' });
  const release = site.issues.get(prep.keys.release);
  const history = [];
  site.fieldHistory = async () => [...history];
  const opts = { proposalId: prep.proposalId, issueKey: prep.keys.release, expected: '2027-03-08', site, sleep: async () => {} };
  const not = await l16Verify(store, opts);
  assert.equal(not.ok, false, 'nothing applied yet');
  await applyToJira({ ...base, io: {
    canEdit: async () => true,
    read: async () => structuredClone(release.fields),
    write: async (_id, f) => {
      history.push({ at: 't', from: release.fields.duedate, to: f.duedate, authorId: dev, authorType: 'atlassian' });
      release.fields.duedate = f.duedate;
      return 'OK';
    },
  } }, dev, { receiptId: a.receiptId });
  const r = await l16Verify(store, opts);
  assert.equal(r.ok, true, JSON.stringify(r.steps.filter((s) => !s.ok)));
  assert.ok(!JSON.stringify(r).includes(dev), 'the developer account id is never returned');
});

test('L16 permission loss read-back: passes when the apply was refused for want of edit permission, fails before any attempt (logic check only)', async () => {
  const site = fakeSite();
  const store = createMemoryStore();
  const dev = 'dev-account-0001';
  const prep = await l16Prepare(store, 'test5', { projectKey: 'PLAT', assignee: dev, site, sleep: async () => {} });
  const seeAll = createOracle({ visibleIssues: async (_p, ids) => new Set(ids), visiblePages: async (_p, ids) => new Set(ids), browsableProjects: async (_p, k) => new Set(k) });
  const base = { store, oracle: seeAll, now: () => Date.now(), sleep: async () => {}, readIssues: site.readIssues, readPages: site.readPages };
  const v = await approvalView(base, dev, prep.proposalId);
  const a = await approve(base, dev, { proposalId: prep.proposalId, bindingHash: v.bindingHash, decision: 'approve' });
  site.fieldHistory = async () => [];
  const opts = { proposalId: prep.proposalId, issueKey: prep.keys.release, original: '2027-03-05', site };
  assert.equal((await l16VerifyRefused(store, opts)).ok, false, 'no apply attempted yet');
  let writes = 0;
  const r1 = await applyToJira({ ...base, io: { canEdit: async () => false, read: async () => ({}), write: async () => { writes += 1; return 'OK'; } } }, dev, { receiptId: a.receiptId });
  assert.equal(r1.fields[0].state, 'FORBIDDEN');
  assert.equal(writes, 0);
  const r = await l16VerifyRefused(store, opts);
  assert.equal(r.ok, true, JSON.stringify(r.steps.filter((s) => !s.ok)));
  assert.ok(!JSON.stringify(r).includes(dev), 'the developer account id is never returned');
});

for (const [name, fn] of [['L5 source race', l5Race], ['L7 interrupted write-back', l7Writeback], ['L11 sweep fallback', l11Fallback]]) {
  test(`${name}: the live check's own logic passes on a simulated site (logic check only)`, async () => {
    const r = await fn(createMemoryStore(), 'sim1', { projectKey: 'PLAT', site: fakeSite({ searchLagCalls: 0 }), sleep: async () => {} });
    assert.equal(r.ok, true, JSON.stringify(r.steps.filter((s) => !s.ok)));
  });
}
