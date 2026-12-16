import { test } from 'node:test';
import assert from 'node:assert/strict';
import { world } from './support.js';
import { seedSample } from '../src/fixtures/seed.js';
import { propose, withdraw } from '../src/services/negotiation.js';
import { runNotify, notifyTargets, NOTIFY_TEXT, notifyAdf } from '../src/services/notify.js';
import { runJob } from '../src/services/worker.js';

function fakeComments({ addTwice = false } = {}) {
  let seq = 100;
  const comments = []; // {id, created, marker, app}
  return {
    comments,
    list: async () => comments.filter((c) => c.app).map(({ id, created }) => ({ id, created })).reverse(),
    marker: async (id) => comments.find((c) => c.id === id)?.marker ?? null,
    add: async (_issue, _adf, marker) => {
      for (let k = 0; k < (addTwice ? 2 : 1); k++) comments.push({ id: String(++seq), created: `2027-01-01T00:00:${String(seq).slice(-2)}`, marker, app: true });
      return String(seq);
    },
    del: async (_issue, id) => { const i = comments.findIndex((c) => c.id === id); if (i >= 0) comments.splice(i, 1); return true; },
  };
}

const resolve = [{ op: 'edit', cid: 'c:sample-legal:policy', value: 7 }, { op: 'edit', cid: 'jl:sample-2', value: -2 }];

test('fixed template: no values, dates, names or scope', () => {
  assert.doesNotMatch(NOTIFY_TEXT, /\d/);
  assert.equal(notifyAdf().content[0].content[0].text, NOTIFY_TEXT);
});

test('propose queues one notify job per owner issue in the same transaction; none for the proposer', async () => {
  const w = world();
  await seedSample(w.deps('app'));
  const pushed = [];
  const p = await propose({ ...w.deps('sample-sales'), push: async (k) => pushed.push(k) }, 'sample-sales', { changes: resolve });
  const jobs = w.store.dump('job').filter((j) => j.value.type === 'notify');
  // c:sample-legal:policy is a Confluence commitment (no comment); jl:sample-2 lands on its blocked issue.
  assert.equal(jobs.length, 1);
  assert.deepEqual(pushed, jobs.map((j) => j.key));
  assert.match(jobs[0].key, new RegExp(`^notify:${p.proposalId}:r1:\\d+$`));
  const d = new Map([['j:1:due', { owner: { accountId: 'me' } }]]);
  assert.deepEqual(notifyTargets([{ cid: 'j:1:due' }], d, 'me'), [], 'proposer owns it: no comment');
});

test('notify posts once; a re-run finds the marker and posts nothing; duplicates are reconciled', async () => {
  const w = world();
  await seedSample(w.deps('app'));
  const p = await propose(w.deps('sample-sales'), 'sample-sales', { changes: resolve });
  const io = fakeComments();
  const payload = { proposalId: p.proposalId, revision: 1, issueId: '10112' };
  assert.equal((await runNotify({ store: w.store, io }, payload, 'm1')).outcome, 'POSTED');
  assert.equal((await runNotify({ store: w.store, io }, payload, 'm1')).outcome, 'ALREADY_POSTED');
  assert.equal(io.comments.length, 1);
  const dup = fakeComments({ addTwice: true });
  const r = await runNotify({ store: w.store, io: dup }, payload, 'm2');
  assert.equal(r.duplicatesRemoved, 1);
  assert.equal(dup.comments.length, 1);
  assert.equal(dup.comments[0].id, '101', 'the older comment is kept');
});

test('notify is a no-op once the proposal is no longer open', async () => {
  const w = world();
  await seedSample(w.deps('app'));
  const p = await propose(w.deps('sample-sales'), 'sample-sales', { changes: resolve });
  await withdraw(w.deps('sample-sales'), 'sample-sales', p.proposalId);
  const io = fakeComments();
  assert.equal((await runNotify({ store: w.store, io }, { proposalId: p.proposalId, revision: 1, issueId: '10112' }, 'm')).outcome, 'OBSOLETE');
  assert.equal(io.comments.length, 0);
});

test('worker runs notify jobs under a fenced claim', async () => {
  const w = world();
  await seedSample(w.deps('app'));
  await propose(w.deps('sample-sales'), 'sample-sales', { changes: resolve });
  const [job] = w.store.dump('job').filter((j) => j.value.type === 'notify');
  const io = fakeComments();
  const r = await runJob({ ...w.deps('app'), io }, job.key, async () => {});
  assert.equal(r.outcome, 'POSTED');
  assert.equal((await w.store.get('job', job.key)).state, 'SUCCEEDED');
  assert.deepEqual(await runJob({ ...w.deps('app'), io }, job.key, async () => {}), { skipped: true });
});
