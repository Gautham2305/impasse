import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryStore } from '../src/store/memory.js';
import { enqueue, claim, complete, fail, retryDead, fencedJobOp, dueJobs, MAX_ATTEMPTS } from '../src/store/jobs.js';

const job = (key) => ({ key, type: 'sync', payload: { issueId: '10101' }, now: 1000 });

test('duplicate enqueue x5 (concurrent) → exactly one job', async () => {
  const store = createMemoryStore();
  const res = await Promise.all(Array.from({ length: 5 }, () => enqueue(store, job('sync:jira:10101:1700'))));
  assert.equal(res.filter((r) => r.created).length, 1);
  assert.equal(store.dump('job').length, 1);
});

test('concurrent claims → one owner', async () => {
  const store = createMemoryStore();
  await enqueue(store, job('j1'));
  const claims = await Promise.all(Array.from({ length: 6 }, () => claim(store, 'j1', { now: 2000, leaseMs: 60000 })));
  assert.equal(claims.filter(Boolean).length, 1);
});

test('expired lease: reclaimed; the late worker commit is rejected atomically with its result', async () => {
  const store = createMemoryStore();
  await enqueue(store, job('j1'));
  const w1 = await claim(store, 'j1', { now: 2000, leaseMs: 1000 });
  assert.equal(await claim(store, 'j1', { now: 2500, leaseMs: 1000 }), null, 'lease still valid');
  const w2 = await claim(store, 'j1', { now: 3500, leaseMs: 1000 });
  assert.ok(w2 && w2.fence === w1.fence + 1);
  const resultOp = (v) => ({ op: 'set', entity: 'settings', key: 'result', value: { version: 1, v } });
  await assert.rejects(complete(store, w1, [resultOp('stale')], { now: 3600 }), (e) => e.code === 'FENCED');
  assert.equal(await store.get('settings', 'result'), undefined, 'stale result not written');
  await complete(store, w2, [resultOp('fresh')], { now: 3700 });
  assert.equal((await store.get('settings', 'result')).v, 'fresh');
  assert.equal((await store.get('job', 'j1')).state, 'SUCCEEDED');
  assert.equal(await fail(store, w1, { now: 3800, error: 'late' }), 'FENCED', 'late failure report is ignored');
});

test('retries with backoff, DEAD after 5 attempts, manual retry', async () => {
  const store = createMemoryStore();
  await enqueue(store, job('j1'));
  let now = 1000;
  for (let i = 1; i <= MAX_ATTEMPTS; i++) {
    const c = await claim(store, 'j1', { now, leaseMs: 1000 });
    assert.ok(c, `attempt ${i} claimable`);
    const st = await fail(store, c, { now, error: 'boom' });
    assert.equal(st, i === MAX_ATTEMPTS ? 'DEAD' : 'RETRY_WAIT');
    const j = await store.get('job', 'j1');
    if (st === 'RETRY_WAIT') {
      assert.ok(j.nextAt > now);
      assert.equal(await claim(store, 'j1', { now, leaseMs: 1000 }), null, 'not before backoff');
      now = j.nextAt;
    }
  }
  assert.equal(await claim(store, 'j1', { now: now + 1e9, leaseMs: 1000 }), null, 'DEAD is not claimable');
  assert.ok(await retryDead(store, 'j1', { now }));
  assert.ok(await claim(store, 'j1', { now, leaseMs: 1000 }));
});

test('fence op conditions name fence and RUNNING; sweep lists due and expired jobs', async () => {
  const store = createMemoryStore();
  await enqueue(store, job('a'));
  await enqueue(store, { ...job('b'), now: 5000 });
  const c = await claim(store, 'a', { now: 1000, leaseMs: 100 });
  const op = fencedJobOp(c, 'SUCCEEDED');
  assert.deepEqual(op.cond.map((x) => x.attr), ['fence', 'state']);
  assert.deepEqual(await dueJobs(store, { now: 1050 }), []);
  assert.deepEqual((await dueJobs(store, { now: 6000 })).sort(), ['a', 'b']);
});
