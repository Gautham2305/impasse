// A4 leak scan (differential): a restricted caller's outputs must be identical
// whether or not the hidden data exists. Plus pre-flight and simulate basics.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { world, seedAtlas } from './support.js';
import { scopeStatus, checkCommitment, simulate, listScopes } from '../src/services/status.js';
import { propose } from '../src/services/negotiation.js';
import { addToIndex } from '../src/services/discover.js';

const touchesLegal = (c) => JSON.stringify(c.subject).includes('10107');

async function outputsFor(w, who) {
  const d = w.deps(who);
  const status = await scopeStatus(d, who, 'scope:atlas');
  delete status.scope.version;
  const check = await checkCommitment(d, who, { kind: 'DEADLINE', subject: { event: 'e:10103:f' }, value: '2027-02-02' });
  const sim = await simulate(d, who, 'scope:atlas', {});
  const prop = await propose(d, who, { changes: [{ op: 'add', commitment: { kind: 'DURATION', subject: { task: '10112' }, value: 4 } }] });
  return JSON.stringify({ status, check, sim, preview: prop.preview });
}

test('restricted caller sees identical outputs with and without hidden data', async () => {
  const withHidden = world({ hidden: { outsider: new Set(['i:10107', 'p:9001']) } });
  await seedAtlas(withHidden);
  const without = world();
  await seedAtlas(without, { mutateModel: (m) => { m.commitments = m.commitments.filter((c) => !touchesLegal(c)); m.events = m.events.filter((e) => e.task !== '10107'); } });
  const a = await outputsFor(withHidden, 'outsider');
  const b = await outputsFor(without, 'outsider');
  assert.equal(a, b);
  for (const secret of ['10107', 'LEGAL', 'sample-legal', 'Legal review']) assert.ok(!a.includes(secret), `leaked ${secret}`);
  assert.match(a, /"basis":"caller_visible"/);
  assert.match(a, /"authoritative":false/);
});

test('the full-access caller sees the impossibility, exact options and the proven combination', async () => {
  const w = world();
  await seedAtlas(w);
  const s = await scopeStatus(w.deps('sample-sales'), 'sample-sales', 'scope:atlas');
  assert.equal(s.verdict.feasibility, 'IMPOSSIBLE');
  assert.equal(s.verdict.promise.gapDays, 5);
  const move = s.options.find((o) => o.type === 'MOVE_PROMISE');
  assert.equal(move.to, 'Sat, Feb 6, 2027');
  const combo = s.options.find((o) => o.type === 'COMBINED');
  assert.equal(combo.label, 'Fewest negotiated days — proven');
  const sim = await simulate(w.deps('sample-sales'), 'sample-sales', 'scope:atlas', { 'c:sample-legal:policy': 3, 'jl:sample-2': 2 });
  assert.equal(sim.feasibility, 'HOLDS');
  assert.ok(sim.canvas.rows.find((r) => r.id === '10188').slackDays === 0);
  await assert.rejects(simulate(w.deps('sample-sales'), 'sample-sales', 'scope:atlas', { 'c:sample-legal:policy': 1.5 }), (e) => e.code === 'INVALID_INPUT');
  await assert.rejects(simulate(w.deps('sample-sales'), 'sample-sales', 'scope:atlas', { nope: 1 }), (e) => e.code === 'NOT_FOUND');
});

test('pre-flight: Sales asks whether it can promise Feb 3 → impossible, with the earliest date', async () => {
  const w = world();
  await seedAtlas(w);
  const r = await checkCommitment(w.deps('agent'), 'agent', { kind: 'DEADLINE', subject: { event: 'e:10188:f' }, value: '2027-02-03' });
  assert.equal(r.feasibility, 'IMPOSSIBLE');
  await assert.rejects(checkCommitment(w.deps('agent'), 'agent', { kind: 'DEADLINE', subject: { event: 'e:nope:f' }, value: '2027-02-03' }), (e) => e.code === 'NOT_FOUND');
  await assert.rejects(checkCommitment(w.deps('agent'), 'agent', { kind: 'DEADLINE', subject: { event: 'e:10188:f' }, value: '2027-02-30' }), (e) => e.code === 'INVALID_INPUT');
});

test('scopes the caller cannot fully view do not exist for them', async () => {
  const w = world({ hidden: { outsider: new Set(['proj:LEGAL']) } });
  await seedAtlas(w);
  const s = await w.store.get('scope', 'scope:atlas');
  await w.store.transact([{ op: 'set', entity: 'scope', key: s.id, value: { ...s, rev: 2, definition: { projects: ['PLAT', 'LEGAL'], pages: [] } } }]);
  await addToIndex(w.store, 'scope:atlas');
  assert.equal((await listScopes(w.deps('outsider'), 'outsider')).length, 0);
  assert.equal((await listScopes(w.deps('sample-sales'), 'sample-sales')).length, 1);
  await assert.rejects(scopeStatus(w.deps('outsider'), 'outsider', 'scope:atlas'), (e) => e.code === 'NOT_FOUND');
});

test('unparsed sources recorded at creation are named only to callers who can view them', async () => {
  const w = world({ hidden: { outsider: new Set(['i:10107']) } });
  await seedAtlas(w);
  const scope = await w.store.get('scope', 'scope:atlas');
  scope.invalid = [
    { ref: 'PLAT-1:due', reason: 'INVALID_DATE', src: 'i:10101' },
    { ref: 'LEGAL-9:estimate', reason: 'INVALID_NUMBER', src: 'i:10107' },
    { ref: 'LEGAL-8:due', reason: 'INVALID_DATE' }, // recorded before anchors were stored
  ];
  await w.store.transact([{ op: 'set', entity: 'scope', key: 'scope:atlas', value: scope }]);
  const view = await scopeStatus(w.deps('outsider'), 'outsider', 'scope:atlas');
  assert.deepEqual(view.verdict.missingSources, ['PLAT-1:due']);
  assert.ok(!JSON.stringify(view).includes('LEGAL-'));
});
