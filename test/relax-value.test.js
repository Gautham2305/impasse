import { test } from 'node:test';
import assert from 'node:assert/strict';
import { relaxedValue, compile, withRelaxation } from '../src/domain/compile.js';
import { analyze } from '../src/domain/solver.js';
import { atlasModel } from '../src/fixtures/atlas.js';

test('relaxedValue follows the kind → edge table', () => {
  assert.equal(relaxedValue({ kind: 'PRECEDENCE', value: 10 }, 3), 7);
  assert.equal(relaxedValue({ kind: 'DURATION', value: 12 }, 2), 10);
  assert.equal(relaxedValue({ kind: 'MAX_GAP', value: 4 }, 2), 6);
  assert.equal(relaxedValue({ kind: 'DEADLINE', value: '2027-02-01' }, 5), '2027-02-06');
  assert.equal(relaxedValue({ kind: 'RELEASE', value: '2027-03-01' }, 1), '2027-02-28');
  assert.throws(() => relaxedValue({ kind: 'DEADLINE', value: '2027-02-01' }, -1));
});

test('editing values with relaxedValue equals relaxing edges (Atlas)', () => {
  const m = atlasModel();
  const relax = { 'c:sample-legal:policy': 3, 'jl:sample-2': 2 };
  const g = compile(m);
  const viaEdges = analyze(withRelaxation(g, new Map(Object.entries(relax))));
  const edited = { ...m, commitments: m.commitments.map((c) => (c.id in relax ? { ...c, value: relaxedValue(c, relax[c.id]) } : c)) };
  const viaValues = analyze(compile(edited));
  assert.equal(viaEdges.feasibility, 'HOLDS');
  assert.equal(viaValues.feasibility, 'HOLDS');
  assert.deepEqual([...viaValues.earliest], [...viaEdges.earliest]);
});
