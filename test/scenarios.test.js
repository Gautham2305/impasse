// Canonical Atlas scenario: exact numbers (blueprint §4.7, AC2).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { atlasModel } from '../src/fixtures/atlas.js';
import { compile, withRelaxation } from '../src/domain/compile.js';
import { analyze, bindingChain } from '../src/domain/solver.js';
import { resolutions, optimalityLabel } from '../src/domain/resolve.js';
import { summarize } from '../src/domain/explain.js';
import { parseDate, formatDate } from '../src/domain/dates.js';
import { verifyCycle } from '../src/domain/verifier.js';

test('Atlas: IMPOSSIBLE by 5 days, earliest Sat Feb 6 2027', () => {
  const g = compile(atlasModel());
  assert.deepEqual(g.invalid, []);
  const v = analyze(g);
  assert.equal(v.feasibility, 'IMPOSSIBLE');
  assert.deepEqual(v.dependsOnUnconfirmed, []);
  assert.equal(v.promise.gap, 5);
  assert.equal(formatDate(v.promise.earliest), '2027-02-06');
  assert.equal(v.proofs[0].deficit, 5);
  assert.ok(verifyCycle(g.edges, v.proofs[0].edges, 5).ok);
  const s = summarize(g, v);
  assert.equal(s.headline, 'Impossible by 5 days');
  assert.equal(s.promise.earliestProvable, 'Sat, Feb 6, 2027');
  const lines = s.proofs[0].lines;
  assert.equal(lines[0].bound, 'Fri, Jan 8, 2027');
  assert.ok(lines.some((l) => l.bound === 'Wed, Jan 20, 2027'));
  assert.ok(lines.some((l) => l.bound === 'Sat, Jan 30, 2027'));
  assert.equal(lines.at(-1).bound, 'contradiction: 5 days');
  const cited = new Set(v.proofs[0].edges.map((e) => e.cid).filter(Boolean));
  for (const cid of ['j:10101:start', 'j:10101:est', 'c:sample-legal:policy', 'jl:sample-2', 'j:10103:est', 'jl:sample-3', 'j:10188:due']) {
    assert.ok(cited.has(cid), `proof must cite ${cid}`);
  }
});

test('Atlas resolutions: move promise exact; single levers not enough; combination proven', () => {
  const g = compile(atlasModel());
  const { needed, options } = resolutions(g);
  assert.ok(needed);
  const move = options.find((o) => o.type === 'MOVE_PROMISE');
  assert.equal(move.days, 5);
  assert.equal(formatDate(move.to), '2027-02-06');
  assert.ok(move.withinFlex && move.verified);
  const legal = options.find((o) => o.type === 'SINGLE_LEVER' && o.cid === 'c:sample-legal:policy');
  assert.equal(legal.required, 5);
  assert.equal(legal.sufficient, false);
  const overlap = options.find((o) => o.type === 'SINGLE_LEVER' && o.cid === 'jl:sample-2');
  assert.equal(overlap.required, 5);
  assert.equal(overlap.sufficient, false);
  const combo = options.find((o) => o.type === 'COMBINED');
  assert.ok(combo.feasible && combo.verified);
  assert.deepEqual(combo.changes.map((c) => [c.cid, c.days]), [['c:sample-legal:policy', 3], ['jl:sample-2', 2]]);
  assert.equal(combo.days, 5);
  assert.equal(optimalityLabel(combo), 'Fewest negotiated days — proven');
});

test('Atlas after Legal 10→7 and overlap 2: HOLDS with zero slack on the launch', () => {
  const g = compile(atlasModel());
  const relaxed = withRelaxation(g, new Map([['c:sample-legal:policy', 3], ['jl:sample-2', 2]]));
  const v = analyze(relaxed);
  assert.equal(v.feasibility, 'HOLDS');
  const launch = 'e:10188:f';
  assert.equal(v.earliest.get(launch), parseDate('2027-02-01'));
  assert.equal(v.latest.get(launch), parseDate('2027-02-01'));
  const chain = bindingChain(v.earlyPred, launch).map((e) => e.cid ?? e.id);
  assert.ok(chain.includes('c:sample-legal:policy'));
  const s = summarize(relaxed, v);
  assert.equal(s.headline, 'Holds');
  assert.match(s.disclaimer, /not a delivery forecast/);
  // Docs branch keeps exactly 3 days of slack (used by the two-agent race).
  assert.equal(v.latest.get('e:10112:f') - v.earliest.get('e:10112:f'), 3);
});

test('Atlas two-agent race: each addition holds alone, both together do not', () => {
  const base = atlasModel();
  const resolved = (extra) => {
    const m = structuredClone(base);
    const legal = m.commitments.find((c) => c.id === 'c:sample-legal:policy');
    legal.value = 7;
    const overlap = m.commitments.find((c) => c.id === 'jl:sample-2');
    overlap.value = -2;
    m.commitments.push(...extra);
    return analyze(compile(m)).feasibility;
  };
  const agentA = { id: 'a:agentA', kind: 'DURATION', subject: { task: '10112' }, value: 7, strength: 'HARD', status: 'CONFIRMED' };
  const agentB = { id: 'a:agentB', kind: 'PRECEDENCE', subject: { from: 'e:10101:f', to: 'e:10112:s' }, value: 2, strength: 'HARD', status: 'CONFIRMED' };
  assert.equal(resolved([]), 'HOLDS');
  assert.equal(resolved([agentA]), 'HOLDS');
  assert.equal(resolved([agentB]), 'HOLDS');
  assert.equal(resolved([agentA, agentB]), 'IMPOSSIBLE');
});

test('unconfirmed readings: proof needing them is conditional; holds-with-readings is conditional', () => {
  const m = atlasModel();
  m.commitments.find((c) => c.id === 'c:sample-legal:policy').status = 'UNCONFIRMED';
  const v = analyze(compile(m));
  assert.equal(v.feasibility, 'IMPOSSIBLE');
  assert.deepEqual(v.dependsOnUnconfirmed, ['c:sample-legal:policy']);
  assert.match(summarize(compile(m), v).headline, /^Impossible by 5 days if 1 unconfirmed reading is right/);
});

test('missing sources and unconfirmed readings stay independent in the headline', () => {
  const m = atlasModel();
  m.commitments = m.commitments.filter((c) => c.id !== 'j:10188:due');
  m.commitments.find((c) => c.id === 'j:10112:est').status = 'UNCONFIRMED';
  const g = compile(m);
  const v = analyze(g, { missingSources: ['confluence:page:999'] });
  assert.equal(v.feasibility, 'HOLDS');
  assert.equal(summarize(g, v).headline, "Holds · conditional on 1 reading · 1 source couldn't be read");
});
