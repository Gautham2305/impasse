// The L2 and L12 harness logic on the memory store (logic check only, A7).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { world } from './support.js';
import { overlapChecks, performanceChecks, percentile, scaleModel } from '../src/handlers/harness-scenarios.js';
import { compile } from '../src/domain/compile.js';
import { analyze } from '../src/domain/solver.js';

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
