// Property tests: Bellman–Ford vs Floyd–Warshall on random networks, every
// certificate verified, every proof minimal (removing any edge makes it feasible).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rng, randomGraph } from './helpers.js';
import { findNegativeCycle, findProofs, schedule, cycleWeight } from '../src/domain/solver.js';
import { verifyCycle, verifyWitness, floydWarshall } from '../src/domain/verifier.js';

function checkInstance(g) {
  const cycle = findNegativeCycle(g.nodes, g.edges);
  const fw = floydWarshall(g.nodes, g.edges);
  assert.equal(cycle === null, fw.feasible, 'BF and FW disagree on feasibility');
  if (cycle) {
    const v = verifyCycle(g.edges, cycle, -cycleWeight(cycle));
    assert.ok(v.ok, `certificate rejected: ${v.reason}`);
    // Minimality: the cycle alone is infeasible, any edge removed → feasible.
    for (let i = 0; i < cycle.length; i++) {
      const rest = cycle.filter((_, j) => j !== i);
      assert.equal(findNegativeCycle(g.nodes, rest), null, 'proof is not minimal');
    }
    // Determinism: same input, same certificate.
    const again = findNegativeCycle(g.nodes, g.edges);
    assert.deepEqual(again.map((e) => e.id), cycle.map((e) => e.id));
    return false;
  }
  return true;
}

test('10,000 random small networks: BF ≡ FW, certificates verify, proofs minimal', () => {
  const r = rng(1);
  let feasible = 0;
  for (let i = 0; i < 10000; i++) {
    const n = r.int(2, 20);
    const g = randomGraph(r, { n, m: r.int(1, n * 3), lo: -8, hi: 12 });
    if (checkInstance(g)) feasible++;
  }
  // Sanity: the generator produces both outcomes.
  assert.ok(feasible > 1000 && feasible < 9000, `unbalanced generator: ${feasible}`);
});

test('300 larger anchored networks with domain edges: witness and earliest/latest agree with FW', () => {
  const r = rng(2);
  for (let i = 0; i < 300; i++) {
    const n = r.int(20, 80);
    const g = randomGraph(r, { n, m: r.int(n, n * 2), lo: -5, hi: 15, domain: true, anchors: r.int(1, 6) });
    const cycle = findNegativeCycle(g.nodes, g.edges);
    const fw = floydWarshall(g.nodes, g.edges);
    assert.equal(cycle === null, fw.feasible);
    if (cycle) continue;
    const s = schedule(g);
    const w = verifyWitness(g.edges, s.earliest);
    assert.ok(w.ok, w.violations.slice(0, 3).join('; '));
    assert.ok(verifyWitness(g.edges, s.latest).ok, 'latest schedule must also be a witness');
    for (const v of g.nodes) {
      assert.equal(s.latest.get(v), fw.dist('z', v));
      assert.equal(s.earliest.get(v), v === 'z' ? 0 : -fw.dist(v, 'z'));
    }
  }
});

test('findProofs returns distinct verified proofs and never claims more than found', () => {
  const r = rng(3);
  for (let i = 0; i < 500; i++) {
    const g = randomGraph(r, { n: r.int(3, 15), m: r.int(5, 40), lo: -9, hi: 6 });
    const proofs = findProofs(g.nodes, g.edges, 5);
    const keys = new Set();
    for (const p of proofs) {
      assert.ok(verifyCycle(g.edges, p.edges, p.deficit).ok);
      keys.add(p.edges.map((e) => e.id).join(','));
    }
    assert.equal(keys.size, proofs.length, 'duplicate proof');
    assert.ok(proofs.length <= 5);
  }
});
