// The S7/L3 fixture (handlers/harness-live.js) on a simulated site, then what a user
// without the restricted project and page would get from it. Logic check only; the
// products' own permission enforcement is what the live S7 run tests.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryStore } from '../src/store/memory.js';
import { s7Prepare } from '../src/handlers/harness-live.js';
import { createOracle, staticBackend } from '../src/authz/oracle.js';
import { listScopes, scopeStatus } from '../src/services/status.js';
import { propose, accept } from '../src/services/negotiation.js';
import { fakeSite } from './l13-harness.test.js';

test('a user without the restricted items sees the shared scope only and is refused without detail', async () => {
  const site = fakeSite({ searchLagCalls: 0 });
  site.issues.set('LEGAL-1', { id: '60001', key: 'LEGAL-1', fields: { summary: 'impasse-test restricted commitment', labels: [], issuelinks: [], reporter: { accountId: 'someone' }, assignee: null, project: { key: 'LEGAL', name: 'Legal Restricted' }, updated: new Date().toISOString() } });
  const search = site.search;
  site.search = async (jql) => {
    if (jql.startsWith('id in')) return [site.issues.get('LEGAL-1')];
    const found = await search(jql);
    return /OR key = LEGAL-1/.test(jql) ? [...found, structuredClone(site.issues.get('LEGAL-1'))] : found;
  };
  site.idForKey = async (key) => site.issues.get(key)?.id ?? null;

  const store = createMemoryStore();
  const r = await s7Prepare(store, 's7test', { projectKey: 'PLAT', restrictedKey: 'LEGAL-1', site, sleep: async () => {} });
  assert.equal(r.ok, true, JSON.stringify(r.steps.filter((s) => !s.ok)));

  const hidden = { 'user-b': new Set(['i:60001', `p:${r.pageId}`, 'proj:LEGAL']) };
  let t = Date.now();
  const deps = { store, now: () => (t += 1000), oracle: createOracle(staticBackend(hidden)), sleep: async () => {} };
  assert.deepEqual((await listScopes(deps, 'user-b')).map((s) => s.id), [r.sharedScopeId]);
  const view = await scopeStatus(deps, 'user-b', r.sharedScopeId);
  assert.equal(view.coverage, 'caller_visible_only');
  assert.doesNotMatch(JSON.stringify(view), /LEGAL|60001|January|legal review/i);

  const launch = site.issues.get(r.keys.launch).id;
  const p = await propose(deps, 'user-b', { scopeId: r.sharedScopeId, changes: [{ op: 'add', commitment: { kind: 'DEADLINE', subject: { event: `e:${launch}:f` }, value: '2027-01-15' } }] });
  assert.equal(p.preview.feasibility, 'HOLDS', 'what b can see holds');
  const a = await accept(deps, 'user-b', { proposalId: p.proposalId });
  assert.equal(a.code, 'CONFLICTED_RESTRICTED');
  assert.doesNotMatch(JSON.stringify(a), /LEGAL|60001|January|c:|jl:/);
});
