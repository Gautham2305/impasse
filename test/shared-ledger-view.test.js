// Found on the live site with the Atlas fixture: one analysis in a ledger that also holds
// other work must not list that work, and a way out must say which rule it changes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryStore } from '../src/store/memory.js';
import { atlasPrepare } from '../src/handlers/harness-live.js';
import { createOracle } from '../src/authz/oracle.js';
import { scopeStatus, simulate, checkCommitment } from '../src/services/status.js';
import { createScope } from '../src/services/discover.js';
import { propose, approvalView, accept } from '../src/services/negotiation.js';
import { demoSite, opts } from './atlas-fixture.test.js';

test('canvas rows and ways out stay within the analysis and name the rule', async () => {
  const { site } = demoSite();
  const store = createMemoryStore();
  const one = await atlasPrepare(store, opts(site, 'ready', 'one'));
  const two = await atlasPrepare(store, opts(site, 'ready', 'two'));
  const seeAll = createOracle({ visibleIssues: async (_p, ids) => new Set(ids), visiblePages: async (_p, ids) => new Set(ids), browsableProjects: async (_p, k) => new Set(k) });
  const deps = { store, oracle: seeAll };
  const s = await scopeStatus(deps, 'anyone', two.scopeId);
  const sim = await simulate(deps, 'anyone', two.scopeId, {});
  for (const c of [s.canvas, sim.canvas]) {
    assert.equal(c.rows.length, 5);
    for (const key of Object.values(one.keys)) assert.ok(!c.rows.some((r) => r.label.startsWith(`${key} `)), 'no rows from the other analysis');
  }
  const legal = s.options.find((o) => o.type === 'SINGLE_LEVER' && o.cid.startsWith('t:page:'));
  assert.match(legal.what, new RegExp(`${two.keys.legal} .* at least 10 days after ${two.keys.eng} `));
});

test('a conflict in one analysis does not colour a proposal or a check in another', async () => {
  const { site } = demoSite();
  const store = createMemoryStore();
  const broken = await atlasPrepare(store, opts(site, 'ready', 'one'));
  const other = await atlasPrepare(store, opts(site, 'ready', 'two'));
  assert.ok(broken.ok && other.ok);
  const seeAll = createOracle({ visibleIssues: async (_p, ids) => new Set(ids), visiblePages: async (_p, ids) => new Set(ids), browsableProjects: async (_p, k) => new Set(k) });
  const deps = { store, oracle: seeAll, now: () => Date.now(), sleep: async () => {}, readIssues: site.readIssues, readPages: site.readPages, push: async () => {} };
  const cid = other.steps.find((s) => s.step === 'commitment ids').cid;
  // Analysis one is still 5 days short; the fix for analysis two holds on its own.
  const p = await propose(deps, 'agent', { scopeId: other.scopeId, changes: [{ op: 'edit', cid: cid.legal, value: 7 }, { op: 'edit', cid: cid.overlap, value: -2 }] });
  assert.equal(p.preview.feasibility, 'HOLDS');
  const v = await approvalView(deps, 'account-a-0001', p.proposalId);
  assert.equal(v.preview.feasibility, 'HOLDS');
  // An issue with no path to either launch.
  const alone = await site.createIssue({ projectKey: 'PLAT', summary: 'Unrelated', labels: ['alone'], duedate: '2027-03-01' });
  await createScope({ ...deps, jira: { asUserSearch: site.search, asUserDateFields: site.dateFields }, confluence: { asUserReadPages: site.readPages } }, 'agent', { name: 'Alone', jql: 'labels = "alone"', pages: [] });
  const check = (value) => checkCommitment(deps, 'agent', { kind: 'DEADLINE', subject: { event: `e:${alone.id}:f` }, value });
  assert.equal((await check('2027-02-20')).feasibility, 'HOLDS');
  // Still caught where it does apply.
  const launch = site.issues.get(broken.keys.launch).id;
  assert.equal((await checkCommitment(deps, 'agent', { kind: 'DEADLINE', subject: { event: `e:${launch}:f` }, value: '2027-02-03' })).feasibility, 'IMPOSSIBLE');
});

test('a refused competing promise is explained with the promises that conflict, not another analysis', async () => {
  const { site } = demoSite();
  const store = createMemoryStore();
  const broken = await atlasPrepare(store, opts(site, 'ready', 'one'));
  assert.ok(broken.ok);
  const seeAll = createOracle({ visibleIssues: async (_p, ids) => new Set(ids), visiblePages: async (_p, ids) => new Set(ids), browsableProjects: async (_p, k) => new Set(k) });
  const deps = { store, oracle: seeAll, now: () => Date.now(), sleep: async () => {}, readIssues: site.readIssues, readPages: site.readPages, push: async () => {} };
  const alone = await site.createIssue({ projectKey: 'PLAT', summary: 'Guides', labels: ['alone'], duedate: '2027-03-01' });
  await createScope({ ...deps, jira: { asUserSearch: site.search, asUserDateFields: site.dateFields }, confluence: { asUserReadPages: site.readPages } }, 'agent', { name: 'Alone', jql: 'labels = "alone"', pages: [] });
  const add = (kind, point, value) => propose(deps, 'agent', { changes: [{ op: 'add', commitment: { kind, subject: { event: `e:${alone.id}:${point}` }, value } }] });
  const first = await add('DEADLINE', 'f', '2027-02-20');
  const second = await add('RELEASE', 's', '2027-02-23');
  assert.equal((await accept(deps, 'agent', { proposalId: first.proposalId })).state, 'ACCEPTED');
  const r = await accept(deps, 'agent', { proposalId: second.proposalId });
  assert.equal(r.state, 'CONFLICTED');
  assert.equal(r.proof.deficitDays, 3);
  const cids = r.proof.lines.map((l) => l.commitmentId).filter(Boolean);
  assert.equal(cids.length, 2);
  assert.ok(cids.every((c) => c.startsWith('a:')), 'both lines are the competing promises');
});
