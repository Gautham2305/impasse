// Found on the live site with the Atlas fixture: one analysis in a ledger that also holds
// other work must not list that work, and a way out must say which rule it changes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryStore } from '../src/store/memory.js';
import { atlasPrepare } from '../src/handlers/harness-live.js';
import { createOracle } from '../src/authz/oracle.js';
import { scopeStatus, simulate } from '../src/services/status.js';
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
