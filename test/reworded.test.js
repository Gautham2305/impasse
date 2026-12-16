// A policy sentence reworded on a page must not silently drop out of the plan.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { world } from './support.js';
import { mapReadings } from '../src/domain/sourcemap.js';
import { applyUpdates } from '../src/services/sync.js';
import { refreshSources } from '../src/services/fingerprint.js';
import { membersOf } from '../src/services/view.js';
import { readHead } from '../src/store/ledger.js';
import { pollOnOpen, runJob, OPEN_POLL_MS } from '../src/services/worker.js';
import { issueCommitments } from '../src/services/surfaces.js';

const keys = new Map([['PLAT-1', '1'], ['PLAT-2', '2']]);
const page = (version, sentence) => ({ id: '900', version, status: 'current', ownerId: 'policy-owner', adf: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: sentence }] }] } });
const rule = (days) => `Release approval requires a minimum of ${days} calendar days after PLAT-1 is complete.`;

async function setup() {
  const w = world();
  const first = mapReadings({ ...page(1, rule(10)), subjectKey: 'PLAT-2' }, keys).updates;
  assert.equal(first.length, 1);
  const events = ['1', '2'].flatMap((i) => [{ id: `e:${i}:s`, label: 's', kind: 'start', task: i }, { id: `e:${i}:f`, label: 'f', kind: 'finish', task: i }]);
  await applyUpdates(w.deps('app'), [{ ...first[0], event: events }]);
  const readings = async () => (await readHead(w.store)).commitments.map((c) => [c.value, c.status]).sort();
  const read = async (version, sentence) => refreshSources(
    { ...w.deps('app'), readIssues: async () => ['1', '2'].map((id) => ({ id, key: `PLAT-${id}`, fields: { summary: 's', issuelinks: [], updated: '2026-12-16T00:00:00.000Z' } })), readPages: async () => [page(version, sentence)] },
    (await readHead(w.store)).commitments.filter((c) => c.status !== 'SOURCE_DELETED').map((c) => c.id),
  );
  return { w, first: first[0].cid, readings, read };
}

test('a reworded rule replaces the old reading, unconfirmed, and stays in the scope', async () => {
  const { w, first, readings, read } = await setup();
  await read(2, rule(12));
  assert.deepEqual(await readings(), [[10, 'SOURCE_DELETED'], [12, 'UNCONFIRMED']]);
  const head = await readHead(w.store);
  const next = head.commitments.find((c) => c.value === 12);
  assert.ok(membersOf({ members: [first] }, head).has(next.id));
  assert.ok(!membersOf({ members: ['other'] }, head).has(next.id), 'a scope that never held the rule gains nothing');
  // Reworded again, then back to the original text: always exactly one live reading.
  await read(3, rule(14));
  await read(4, rule(12));
  assert.deepEqual(await readings(), [[10, 'SOURCE_DELETED'], [12, 'UNCONFIRMED'], [14, 'SOURCE_DELETED']]);
});

test('a removed rule, or an unrelated new one, adds nothing', async () => {
  const { readings, read } = await setup();
  await read(2, 'PLAT-2 starts no earlier than 8 January 2027.');
  assert.deepEqual(await readings(), [[10, 'SOURCE_DELETED']]);
});

test('opening a scope queues one re-read per window, which picks up a change no event reported', async () => {
  const { w, first, readings } = await setup();
  await w.store.transact([{ op: 'set', entity: 'scope', key: 'scope:p', value: { id: 'scope:p', rev: 1, ownerId: 'x', name: 'p', members: [first], definition: { projects: [], pages: [] }, lastReceiptHash: null } }]);
  const queued = [];
  const push = async (k) => queued.push(k);
  const at = 1_000 * OPEN_POLL_MS;
  const deps = { ...w.deps('app'), now: () => at, readIssues: async () => ['1', '2'].map((id) => ({ id, key: `PLAT-${id}`, fields: { summary: 's', issuelinks: [], updated: '2026-12-16T00:00:00.000Z' } })), readPages: async () => [page(2, rule(12))] };
  assert.equal((await pollOnOpen(deps, 'scope:p', push)).enqueued, true);
  assert.equal((await pollOnOpen(deps, 'scope:p', push)).enqueued, false, 'same window');
  assert.equal(queued.length, 1);
  await runJob(deps, queued[0], push);
  assert.deepEqual(await readings(), [[10, 'SOURCE_DELETED'], [12, 'UNCONFIRMED']]);
  assert.equal((await pollOnOpen({ ...deps, now: () => at + OPEN_POLL_MS }, 'scope:p', push)).enqueued, true, 'next window');
  assert.equal((await pollOnOpen(deps, 'scope:none', push)).enqueued, false);
});

test('the issue panel still finds a scope through a reworded rule', async () => {
  const { w, first, read } = await setup();
  await w.store.transact([{ op: 'set', entity: 'scope', key: 'scope:p', value: { id: 'scope:p', rev: 1, ownerId: 'u', name: 'Policy plan', members: [first], definition: { projects: [], pages: [] }, lastReceiptHash: null } }]);
  await w.store.transact([{ op: 'set', entity: 'settings', key: 'scope-index', value: { version: 1, ids: ['scope:p'] } }]);
  await read(2, rule(12));
  const out = await issueCommitments(w.deps('u'), 'u', '2');
  assert.deepEqual(out.scopes.map((s) => s.name), ['Policy plan']);
});
