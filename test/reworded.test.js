// A policy sentence reworded on a page must not silently drop out of the plan.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { world } from './support.js';
import { mapReadings } from '../src/domain/sourcemap.js';
import { applyUpdates } from '../src/services/sync.js';
import { refreshSources } from '../src/services/fingerprint.js';
import { membersOf } from '../src/services/view.js';
import { readHead } from '../src/store/ledger.js';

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
