import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryStore } from '../src/store/memory.js';
import { reserve, settle, sweepReservations, worstCaseMicros, SWEEP_AFTER_MS, BUDGET_KEY } from '../src/store/budget.js';
import { rng } from './helpers.js';

const PRICE = { inMicrosPerToken: 0.5, outMicrosPerToken: 2.5 }; // assumption until S6 confirms

test('worst case for the A3 example: 11 KB request, 700 output tokens ≈ $0.0078', () => {
  assert.equal(worstCaseMicros({ requestBytes: 11000, maxOutputTokens: 700, ...PRICE }), 7750);
  assert.throws(() => worstCaseMicros({ requestBytes: -1, maxOutputTokens: 700, ...PRICE }));
});

test('100 concurrent reservations never exceed the cap', async () => {
  const r = rng(5);
  const store = createMemoryStore();
  store.hooks.beforeTransact = async () => {
    for (let k = r.int(0, 3); k > 0; k--) await new Promise((res) => setImmediate(res));
  };
  const cap = 10_000; // $0.01
  const out = await Promise.allSettled(Array.from({ length: 100 }, (_, i) => reserve(store, { worstMicros: 777, capMicros: cap, now: 1000 + i, purpose: 'test', enabled: true })));
  const ok = out.filter((o) => o.status === 'fulfilled').length;
  const b = await store.get('budget', BUDGET_KEY);
  assert.ok(b.reservedMicros <= cap);
  assert.equal(b.reservedMicros, ok * 777);
  assert.equal(ok, Math.floor(cap / 777));
  for (const o of out) if (o.status === 'rejected') assert.ok(['LLM_BUDGET_EXHAUSTED', 'BUSY_RETRY'].includes(o.reason.code));
});

for (const order of ['settle-then-sweep', 'sweep-then-settle', 'concurrent']) {
  test(`settle vs sweep race (${order}): exactly one applies; late response never lowers the charge`, async () => {
    const store = createMemoryStore();
    const { resId } = await reserve(store, { worstMicros: 7750, capMicros: 2_500_000, now: 0, purpose: 'x', enabled: true });
    const later = SWEEP_AFTER_MS + 1;
    let results;
    if (order === 'settle-then-sweep') results = [await settle(store, resId, { actualMicros: 1200, now: later, mode: 'SETTLED' }), { applied: (await sweepReservations(store, { now: later })) > 0 }];
    else if (order === 'sweep-then-settle') results = [{ applied: (await sweepReservations(store, { now: later })) > 0 }, await settle(store, resId, { actualMicros: 1200, now: later, mode: 'SETTLED' })];
    else results = await Promise.all([settle(store, resId, { actualMicros: 1200, now: later, mode: 'SETTLED' }), sweepReservations(store, { now: later }).then((n) => ({ applied: n > 0 }))]);
    assert.equal(results.filter((x) => x.applied).length, 1);
    const b = await store.get('budget', BUDGET_KEY);
    const res = await store.get('budget_res', resId);
    assert.equal(b.reservedMicros, 0);
    assert.equal(b.spentMicros, res.chargedMicros);
    if (res.state === 'SWEPT') assert.equal(b.spentMicros, 7750);
    else assert.equal(b.spentMicros, 1200);
  });
}

test('duplicate settle is a no-op; missing usage is charged at worst case; crash before settle is swept', async () => {
  const store = createMemoryStore();
  const a = await reserve(store, { worstMicros: 5000, capMicros: 100_000, now: 0, purpose: 'a', enabled: true });
  assert.ok((await settle(store, a.resId, { actualMicros: null, now: 1, mode: 'SETTLED' })).applied);
  assert.equal((await settle(store, a.resId, { actualMicros: 10, now: 2, mode: 'SETTLED' })).applied, false);
  await reserve(store, { worstMicros: 5000, capMicros: 100_000, now: 0, purpose: 'crash', enabled: true });
  assert.equal(await sweepReservations(store, { now: SWEEP_AFTER_MS - 1 }), 0, 'not swept early');
  assert.equal(await sweepReservations(store, { now: SWEEP_AFTER_MS + 1 }), 1);
  const b = await store.get('budget', BUDGET_KEY);
  assert.equal(b.spentMicros, 10_000);
  assert.equal(b.reservedMicros, 0);
});

test('a usage figure above the bound trips the kill switch; disabled and exhausted states refuse', async () => {
  const store = createMemoryStore();
  const r = await reserve(store, { worstMicros: 100, capMicros: 100_000, now: 0, purpose: 'a', enabled: true });
  const out = await settle(store, r.resId, { actualMicros: 150, now: 1, mode: 'SETTLED' });
  assert.ok(out.boundViolated);
  await assert.rejects(reserve(store, { worstMicros: 100, capMicros: 100_000, now: 2, purpose: 'b', enabled: true }), (e) => e.code === 'LLM_DISABLED');
  await assert.rejects(reserve(createMemoryStore(), { worstMicros: 100, capMicros: 100_000, now: 2, purpose: 'b', enabled: false }), (e) => e.code === 'LLM_DISABLED');
  await assert.rejects(reserve(createMemoryStore(), { worstMicros: 200, capMicros: 100, now: 2, purpose: 'b', enabled: true }), (e) => e.code === 'LLM_BUDGET_EXHAUSTED');
});
