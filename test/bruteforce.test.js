// Brute-force cross-checks that do not use shortest paths at all.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rng, randomGraph, bruteFeasible } from './helpers.js';
import { findNegativeCycle } from '../src/domain/solver.js';
import { singleLever, combinedLevers } from '../src/domain/resolve.js';
import { withRelaxation } from '../src/domain/compile.js';

test('feasibility matches exhaustive integer search (2,000 × 3 events, |w| ≤ 6)', () => {
  const r = rng(11);
  for (let i = 0; i < 2000; i++) {
    const g = randomGraph(r, { n: 3, m: r.int(1, 8), lo: -6, hi: 6 });
    const brute = bruteFeasible(g.nodes, g.edges, 6 * 3);
    assert.equal(findNegativeCycle(g.nodes, g.edges) === null, brute, `instance ${i}`);
  }
});

test('feasibility matches exhaustive integer search (150 × 4 events, |w| ≤ 3)', () => {
  const r = rng(12);
  for (let i = 0; i < 150; i++) {
    const g = randomGraph(r, { n: 4, m: r.int(2, 10), lo: -3, hi: 3 });
    const brute = bruteFeasible(g.nodes, g.edges, 3 * 4);
    assert.equal(findNegativeCycle(g.nodes, g.edges) === null, brute, `instance ${i}`);
  }
});

const feasible = (g) => findNegativeCycle(g.nodes, g.edges) === null;

test('single-lever r* equals the brute-force minimum relaxation', () => {
  const r = rng(13);
  let checked = 0;
  for (let i = 0; i < 1500; i++) {
    const g = randomGraph(r, { n: r.int(2, 6), m: r.int(2, 12), lo: -8, hi: 6, levers: 3, flexMax: 60 });
    if (feasible(g)) continue;
    for (const e of g.edges.filter((x) => x.negotiable)) {
      const res = singleLever(g, e);
      let brute = null;
      for (let d = 0; d <= 200; d++) {
        if (feasible(withRelaxation(g, new Map([[e.id, d]])))) { brute = d; break; }
      }
      if (res.reason === 'OTHER_CONFLICT') {
        assert.equal(brute, null, 'lever declared hopeless but brute force fixed it');
        continue;
      }
      assert.equal(res.required, brute, `edge ${e.id}`);
      checked++;
    }
  }
  assert.ok(checked > 200, `too few lever checks: ${checked}`);
});

test('combined levers: always feasible when claimed; "proven" claims match brute-force optimum', () => {
  const r = rng(14);
  let provenSeen = 0;
  for (let i = 0; i < 1200; i++) {
    const g = randomGraph(r, { n: r.int(2, 5), m: r.int(2, 9), lo: -6, hi: 5, levers: 3, flexMax: 4, domain: true });
    if (feasible(g)) continue;
    const res = combinedLevers(g);
    const levers = g.edges.filter((e) => e.negotiable);
    // Brute force over every relaxation vector within flex.
    let bestCost = null;
    let bestDays = null;
    const vec = new Array(levers.length).fill(0);
    for (;;) {
      const relax = new Map(levers.map((e, j) => [e.id, vec[j]]));
      if (feasible(withRelaxation(g, relax))) {
        const cost = levers.reduce((s, e, j) => s + vec[j] * e.cost, 0);
        const days = vec.reduce((s, x) => s + x, 0);
        if (bestCost === null || cost < bestCost) bestCost = cost;
        if (bestDays === null || days < bestDays) bestDays = days;
      }
      let j = 0;
      while (j < vec.length) {
        if (vec[j] < levers[j].flex) { vec[j]++; break; }
        vec[j] = 0;
        j++;
      }
      if (j === vec.length) break;
    }
    if (!res.feasible) {
      // Greedy may fail where a solution exists only if it is not claimed feasible;
      // it must never claim feasibility falsely.
      continue;
    }
    const relax = new Map(res.changes.map((c) => [c.edgeId, c.days]));
    assert.ok(feasible(withRelaxation(g, relax)), 'claimed feasible but is not');
    assert.ok(bestCost !== null);
    assert.ok(res.lowerBoundCost <= bestCost, 'lower bound exceeds optimum');
    assert.ok(res.lowerBoundDays <= bestDays, 'day lower bound exceeds optimum');
    if (res.provenCost) { assert.equal(res.cost, bestCost, 'proven cost is not optimal'); provenSeen++; }
    if (res.provenDays) assert.equal(res.days, bestDays, 'proven days is not optimal');
  }
  assert.ok(provenSeen > 50, `too few proven cases exercised: ${provenSeen}`);
});
