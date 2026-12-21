// The bundled sample, job failure handling and the offline verifier's command line.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateKeyPairSync } from 'node:crypto';
import { world, seedAtlas } from './support.js';
import { sampleStatus, sampleSimulate } from '../src/services/sample.js';
import { onSourceHint, runJob } from '../src/services/worker.js';
import { retryDead, enqueue } from '../src/store/jobs.js';
import { propose, approvalView, approve } from '../src/services/negotiation.js';
import { getReceipt } from '../src/services/receiptview.js';

test('the sample shows the five-day contradiction without reading or writing the site', async () => {
  const s = await sampleStatus();
  assert.deepEqual([s.sample, s.verdict.feasibility, s.verdict.promise.gapDays], [true, 'IMPOSSIBLE', 5]);
});

test('sample what-ifs hold when relaxed enough and never carry over to the next request', async () => {
  const r = await sampleSimulate({ 'c:sample-legal:policy': 3, 'jl:sample-2': 2 });
  assert.equal(r.feasibility, 'HOLDS');
  assert.equal((await sampleStatus()).verdict.feasibility, 'IMPOSSIBLE');
});

test('a job that keeps failing is re-pushed with growing delays, then parked until an admin retries it', async () => {
  const w = world();
  await seedAtlas(w);
  const pushes = [];
  const push = async (key, delay) => pushes.push([key, delay]);
  const deps = { ...w.deps('app'), readIssues: async () => { throw Object.assign(new Error('down'), { code: 'SOURCE_UNAVAILABLE' }); } };
  const { key } = await onSourceHint(deps, { anchor: 'i:10101', version: 1 }, push);
  for (let i = 0; i < 5; i++) {
    assert.deepEqual(await runJob(deps, key, push), { failed: true });
    w.advance(3_600_000);
  }
  const job = await w.store.get('job', key);
  assert.deepEqual([job.state, job.attempt, job.lastError], ['DEAD', 5, 'SOURCE_UNAVAILABLE']);
  const delays = pushes.slice(1).map((p) => p[1]);
  assert.equal(delays.length, 4, 'no push once dead');
  assert.deepEqual(delays, [...delays].sort((a, b) => a - b));
  assert.deepEqual(await runJob(deps, key, push), { skipped: true });
  assert.equal(await retryDead(w.store, key, { now: w.clock() }), true);
  assert.equal((await w.store.get('job', key)).state, 'QUEUED');
});

test('jobs of an unknown type, or for a receipt that is gone, finish without doing anything', async () => {
  const w = world();
  await enqueue(w.store, { key: 'x:1', type: 'nope', payload: {}, now: 0 });
  await enqueue(w.store, { key: 'reval:gone', type: 'reval', payload: { receiptId: 'rcpt:00000000000000000000000000' }, now: 0 });
  assert.deepEqual(await runJob(w.deps('app'), 'x:1', async () => {}), { done: true, outcome: 'UNKNOWN_TYPE' });
  assert.deepEqual(await runJob(w.deps('app'), 'reval:gone', async () => {}), { done: true, outcome: 'NOT_ACTIVE' });
  assert.equal((await w.store.get('job', 'x:1')).state, 'SUCCEEDED');
});

test('the offline verifier exits 0 for a real receipt with its pinned key, 3 unpinned, 1 for tampering or a different pinned key, 2 without a file', async () => {
  const w = world();
  await seedAtlas(w);
  const p = await propose(w.deps('sample-sales'), 'sample-sales', { scopeId: 'scope:atlas', changes: [{ op: 'edit', cid: 'c:sample-legal:policy', value: 7 }, { op: 'edit', cid: 'jl:sample-2', value: -2 }] });
  let last;
  for (const who of ['sample-legal', 'sample-marketing']) {
    const v = await approvalView(w.deps(who), who, p.proposalId);
    last = await approve(w.deps(who), who, { proposalId: p.proposalId, bindingHash: v.bindingHash, decision: 'approve' });
  }
  const exported = (await getReceipt(w.deps('sample-sales'), 'sample-sales', last.receiptId)).export;
  const dir = mkdtempSync(join(tmpdir(), 'impasse-'));
  const file = (name, value) => (writeFileSync(join(dir, name), JSON.stringify(value)), join(dir, name));
  const run = (...args) => {
    try {
      execFileSync(process.execPath, ['tools/verify-receipt.mjs', ...args], { stdio: 'pipe' });
      return 0;
    } catch (e) {
      return e.status;
    }
  };
  const good = file('good.json', exported);
  assert.equal(run(good), 3, 'without a pinned key the receipt is not verified (2026-12-21)');
  assert.equal(run(good, '--pubkey', exported.publicKey), 0);
  const other = generateKeyPairSync('ed25519').publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
  assert.equal(run(good, '--pubkey', other), 1);
  assert.equal(run(file('bad.json', { ...exported, body: { ...exported.body, issuedAt: exported.body.issuedAt + 1 } })), 1);
  assert.equal(run(), 2);
});
