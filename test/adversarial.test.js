// Adversarial inputs for compile + solver (blueprint §4.7, A6).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../src/domain/compile.js';
import { analyze, findNegativeCycle } from '../src/domain/solver.js';
import { verifyCycle } from '../src/domain/verifier.js';

const ev = (id, task) => (task ? [{ id: `e:${task}:s`, label: `${id} starts`, kind: 'start', task }, { id: `e:${task}:f`, label: id, kind: 'finish', task }] : [{ id, label: id, kind: 'milestone' }]);
const c = (o) => ({ strength: 'HARD', status: 'CONFIRMED', ...o });

test('zero-weight cycle is feasible (boundary)', () => {
  const g = compile({ events: [...ev('A', 'a'), ...ev('B', 'b')], commitments: [
    c({ id: 'p1', kind: 'PRECEDENCE', subject: { from: 'e:a:f', to: 'e:b:s' }, value: 0 }),
    c({ id: 'p2', kind: 'PRECEDENCE', subject: { from: 'e:b:s', to: 'e:a:f' }, value: 0 }),
  ] });
  assert.equal(analyze(g).feasibility, 'HOLDS');
});

test('self-reference is rejected, duplicates excluded, unknown events excluded', () => {
  const g = compile({ events: [...ev('A', 'a')], commitments: [
    c({ id: 'self', kind: 'PRECEDENCE', subject: { from: 'e:a:f', to: 'e:a:f' }, value: 1 }),
    c({ id: 'dup', kind: 'DURATION', subject: { task: 'a' }, value: 1 }),
    c({ id: 'dup', kind: 'DURATION', subject: { task: 'a' }, value: 2 }),
    c({ id: 'ghost', kind: 'DEADLINE', subject: { event: 'e:zz:f' }, value: '2027-01-01' }),
    c({ id: 'float', kind: 'DURATION', subject: { task: 'a' }, value: 1.5 }),
    c({ id: 'baddate', kind: 'DEADLINE', subject: { event: 'e:a:f' }, value: '2027-02-29' }),
    c({ id: 'odd', kind: 'RELEASE', subject: { event: 'e:a:s' }, value: '1999-12-31' }),
  ] });
  const codes = Object.fromEntries(g.invalid.map((i) => [i.cid, i.code]));
  assert.equal(codes.self, 'SELF_REFERENCE');
  assert.equal(codes.dup, 'DUPLICATE_ID');
  assert.equal(codes.ghost, 'UNKNOWN_EVENT');
  assert.equal(codes.float, 'INVALID_NUMBER');
  assert.equal(codes.baddate, 'INVALID_DATE');
  assert.equal(codes.odd, 'INVALID_DATE');
  const v = analyze(g);
  assert.equal(v.feasibility, 'HOLDS');
  assert.equal(v.invalid.length, 6);
});

test('dismissed and source-deleted commitments are not part of the network', () => {
  const g = compile({ events: [...ev('A', 'a')], commitments: [
    c({ id: 'r', kind: 'RELEASE', subject: { event: 'e:a:s' }, value: '2027-02-10', status: 'DISMISSED' }),
    c({ id: 'd', kind: 'DEADLINE', subject: { event: 'e:a:f' }, value: '2027-02-01', status: 'SOURCE_DELETED' }),
    c({ id: 'k', kind: 'DEADLINE', subject: { event: 'e:a:f' }, value: '2027-02-01' }),
  ] });
  assert.equal(analyze(g).feasibility, 'HOLDS');
  assert.deepEqual([...g.commitments.keys()], ['k']);
});

test('disconnected components and constraint-free events: finite witness, no bounds shown', () => {
  const g = compile({ events: [...ev('A', 'a'), ...ev('B', 'b'), ...ev('Lonely')], commitments: [
    c({ id: 'r', kind: 'RELEASE', subject: { event: 'e:a:s' }, value: '2027-01-01' }),
    c({ id: 'd', kind: 'DEADLINE', subject: { event: 'e:b:f' }, value: '2027-03-01' }),
  ] });
  const v = analyze(g);
  assert.equal(v.feasibility, 'HOLDS');
  for (const node of g.nodes) assert.ok(Number.isFinite(v.earliest.get(node)) && Number.isFinite(v.latest.get(node)));
  // Lonely's earliest is set by its own domain edge ⇒ the UI shows "no lower bound".
  assert.equal(v.earlyPred.get('Lonely').system, 'dmin');
});

test('artificial domain violation is OUT_OF_RANGE, never IMPOSSIBLE, and proofs never cite domain edges', () => {
  const g = compile({ events: [...ev('A', 'a')], commitments: [
    c({ id: 'r', kind: 'RELEASE', subject: { event: 'e:a:s' }, value: '2100-12-01' }),
    c({ id: 'dur', kind: 'DURATION', subject: { task: 'a' }, value: 60 }),
  ] });
  const v = analyze(g);
  assert.equal(v.feasibility, 'OUT_OF_RANGE');
  assert.deepEqual(v.proofs, []);
  assert.ok(v.outOfRange.some((e) => e.cid === 'dur'));
});

test('intrinsic conflict near the domain edge is IMPOSSIBLE with a domain-free proof', () => {
  const g = compile({ events: [...ev('A', 'a')], commitments: [
    c({ id: 'r', kind: 'RELEASE', subject: { event: 'e:a:s' }, value: '2000-01-05' }),
    c({ id: 'd', kind: 'DEADLINE', subject: { event: 'e:a:f' }, value: '2000-01-03' }),
  ] });
  const v = analyze(g);
  assert.equal(v.feasibility, 'IMPOSSIBLE');
  for (const p of v.proofs) {
    assert.ok(p.edges.every((e) => e.system !== 'dmin' && e.system !== 'dmax'));
    assert.ok(verifyCycle(g.edges, p.edges, p.deficit).ok);
  }
});

test('parallel duplicate constraints and long chains', () => {
  const events = [];
  const commitments = [];
  const N = 1500;
  for (let i = 0; i < N; i++) events.push(...ev(`T${i}`, `t${i}`));
  commitments.push(c({ id: 'start', kind: 'RELEASE', subject: { event: 'e:t0:s' }, value: '2027-01-01' }));
  for (let i = 0; i < N; i++) commitments.push(c({ id: `d${String(i).padStart(4, '0')}`, kind: 'DURATION', subject: { task: `t${i}` }, value: 1 }));
  for (let i = 1; i < N; i++) {
    commitments.push(c({ id: `p${String(i).padStart(4, '0')}`, kind: 'PRECEDENCE', subject: { from: `e:t${i - 1}:f`, to: `e:t${i}:s` }, value: 0 }));
  }
  commitments.push(c({ id: 'p0001b', kind: 'PRECEDENCE', subject: { from: 'e:t0:f', to: 'e:t1:s' }, value: 0 })); // parallel duplicate edge
  commitments.push(c({ id: 'end', kind: 'DEADLINE', subject: { event: `e:t${N - 1}:f` }, value: '2032-01-01' }));
  const t0 = performance.now();
  const g = compile({ events, commitments });
  const v = analyze(g);
  const ms = performance.now() - t0;
  assert.equal(v.feasibility, 'HOLDS');
  // Informational only — performance targets are measured live, not asserted here.
  console.log(`chain of ${N} tasks analyzed in ${ms.toFixed(0)} ms (local)`);
});

test('negative self-loop via MAX_GAP smaller than DURATION is a 2-edge proof', () => {
  const g = compile({ events: [...ev('A', 'a')], commitments: [
    c({ id: 'dur', kind: 'DURATION', subject: { task: 'a' }, value: 5 }),
    c({ id: 'gap', kind: 'MAX_GAP', subject: { from: 'e:a:s', to: 'e:a:f' }, value: 3 }),
  ] });
  const cyc = findNegativeCycle(g.nodes, g.edges);
  assert.equal(cyc.length, 2);
  assert.equal(-cyc.reduce((s, e) => s + e.w, 0), 2);
});
