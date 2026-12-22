// "Commitments evaluated" must show the values the solver used. Regression for the live
// defect of 2026-12-22: after simulating Legal 10→7 and an overlap 0→2, the table said
// everything was satisfied while listing the recorded constraints.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sampleStatus } from '../src/services/sample.js';
import { compileModel, solve, commitmentRows } from '../static/app/src/solve.js';

const LEGAL = 'c:sample-legal:policy';
const OVERLAP = 'jl:sample-2';

test('simulated rows carry both the value used and the recorded one', async () => {
  const s = await sampleStatus();
  const g = compileModel(s.model);
  const relax = { [LEGAL]: 3, [OVERLAP]: 2 };
  assert.equal(solve(g, relax).feasibility, 'HOLDS');
  const rows = new Map(commitmentRows(g, s.model.commitments, relax).map((r) => [r.id, r]));
  assert.equal(rows.get(LEGAL).value, '10 days after');
  assert.equal(rows.get(LEGAL).simulated.value, '7 days after');
  assert.match(rows.get(LEGAL).text, /at least 10 days after/);
  assert.match(rows.get(LEGAL).simulated.text, /at least 7 days after/);
  assert.equal(rows.get(OVERLAP).value, 'right after');
  assert.equal(rows.get(OVERLAP).simulated.value, '2 days of overlap');
  assert.match(rows.get(OVERLAP).simulated.text, /no more than 2 days before/);
  for (const [id, r] of rows) if (id !== LEGAL && id !== OVERLAP) assert.equal(r.simulated, null, `${id} is unchanged`);
});

test('without a simulation, or with every lever back at zero, nothing is labelled simulated', async () => {
  const s = await sampleStatus();
  const g = compileModel(s.model);
  for (const relax of [undefined, {}, { [LEGAL]: 0 }]) {
    const rows = commitmentRows(g, s.model.commitments, relax);
    assert.equal(rows.length, s.model.commitments.length);
    assert.ok(rows.every((r) => r.simulated === null));
  }
});
