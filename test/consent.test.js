// A user who has not yet allowed the app: Forge reports NEEDS_AUTHENTICATION_ERR
// from asUser(). The UI must let it escape (that is what shows "Allow access");
// agents must be told what to do. Never "nothing to see". NOT evidence of Forge behaviour (A7).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { world, seedAtlas } from './support.js';
import { createOracle } from '../src/authz/oracle.js';
import { runTool } from '../src/services/tools.js';

const w = world();
await seedAtlas(w);
await w.store.transact([
  { op: 'set', entity: 'scope', key: 'scope:T', value: { id: 'scope:T', name: 'Plan', definition: { projects: ['PLAT'] } } },
  { op: 'set', entity: 'settings', key: 'scope-index', value: { ids: ['scope:T'] } },
]);
const notAllowed = async () => {
  throw Object.assign(new Error('Authentication Required'), { name: 'NEEDS_AUTHENTICATION_ERR' });
};
const deps = (channel) => ({
  ...w.deps('new-user'),
  channel,
  oracle: createOracle({ visibleIssues: notAllowed, visiblePages: notAllowed, browsableProjects: notAllowed }),
  resolveIssueKeys: notAllowed,
});
const calls = [
  ['impasse-list-scopes', {}],
  ['impasse-scope-status', { scopeId: 'scope:T' }],
  ['impasse-check-commitment', { kind: 'DEADLINE', issueKey: 'PLAT-1', date: '2027-03-01' }],
];

test('agent channels are told to allow access, not that nothing exists', async () => {
  for (const [key, input] of calls) {
    for (const channel of ['mcp', 'rovo']) {
      const r = await runTool(deps(channel), 'new-user', key, input);
      assert.deepEqual([r.ok, r.code], [false, 'CONSENT_REQUIRED'], `${key} ${channel}`);
      assert.match(r.summary, /Allow access/);
    }
  }
});

test('the UI lets the platform see the error, so it can ask for consent', async () => {
  for (const [key, input] of calls) {
    await assert.rejects(runTool(deps('ui'), 'new-user', key, input), { name: 'NEEDS_AUTHENTICATION_ERR' }, key);
  }
});
