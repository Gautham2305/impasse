// The L2 and L12 harness logic on the memory store (logic check only, A7).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { world } from './support.js';
import { overlapChecks, performanceChecks, percentile, scaleModel } from '../src/handlers/harness-scenarios.js';
import { compile } from '../src/domain/compile.js';
import { analyze } from '../src/domain/solver.js';
import { scopeStatus } from '../src/services/status.js';

test('L2: a change that only scope 1 could accept is refused because of scope 2, naming its commitment', async () => {
  const w = world();
  const r = await overlapChecks(w.deps);
  assert.equal(r.pass, true, JSON.stringify(r));
  const control = world();
  const c = await overlapChecks(control.deps, { withS2: false });
  assert.equal(c.pass, true, `without scope 2 the same change is accepted: ${JSON.stringify(c)}`);
});

test('L12 harness: the generated plan holds and every timed accept succeeds', async () => {
  const m = scaleModel(60);
  assert.equal(analyze(compile(m)).feasibility, 'HOLDS');
  const w = world();
  const r = await performanceChecks(w.deps, { n: 40, rounds: 3 });
  assert.deepEqual([r.accepted, r.issues], [3, 40], JSON.stringify(r));
  assert.equal(percentile([5, 1, 9, 3], 50), 3);
  assert.equal(percentile([5, 1, 9, 3], 95), 9);
});

test('a scope view of a large plan reads commitment details in batches, not one by one', async () => {
  const w = world();
  await performanceChecks(w.deps, { n: 40, rounds: 1 });
  let single = 0;
  let batches = 0;
  const store = {
    ...w.store,
    get: (entity, key) => (entity === 'commitment' && single++, w.store.get(entity, key)),
    getMany: (entity, keys) => (batches++, assert.ok(keys.length <= 25), Promise.all(keys.map((k) => w.store.get(entity, k)))),
  };
  const view = await scopeStatus({ ...w.deps('scale-owner'), store }, 'scale-owner', 'scope:scale');
  assert.equal(single, 0);
  assert.equal(batches, Math.ceil(view.model.commitments.length / 25));
});
