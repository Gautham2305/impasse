import { test } from 'node:test';
import assert from 'node:assert/strict';
import { world } from './support.js';
import { applyUpdates } from '../src/services/sync.js';
import { confirmReading, declareLever, markPromise } from '../src/services/commitments.js';
import { readHead } from '../src/store/ledger.js';
import { mapReadings } from '../src/domain/sourcemap.js';

const ev = (id) => [{ id: `e:${id}:s`, label: `${id} s`, kind: 'start', task: id }, { id: `e:${id}:f`, label: `${id} f`, kind: 'finish', task: id }];

/** A Legal page reading owned by `legal`, plus a Jira due date owned by `sales`. */
async function seed(w) {
  const keyToId = new Map([['PLAT-1', '901'], ['PLAT-2', '902']]);
  const adf = { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Legal approval requires a minimum of 10 calendar days after PLAT-1 is complete.' }] }] };
  const { updates } = mapReadings({ id: '555', version: 3, adf, subjectKey: 'PLAT-2', ownerId: 'legal' }, keyToId);
  assert.equal(updates.length, 1);
  assert.deepEqual(updates[0].commitment.owner, { accountId: 'legal' }, 'reading owner is the page owner');
  await applyUpdates(w.deps('app'), [
    { ...updates[0], event: [...ev('901'), ...ev('902')] },
    { cid: 'j:902:due', commitment: { kind: 'DEADLINE', subject: { event: 'e:902:f' }, value: '2027-02-01', strength: 'HARD', status: 'CONFIRMED', owner: { accountId: 'sales' }, src: 'i:902', source: { type: 'jira-field' } }, fingerprint: 'f1', sourceVersion: 1 },
  ]);
  return updates[0].cid;
}

test('only the page owner confirms or dismisses a reading; confirmation is idempotent and bumps rev', async () => {
  const w = world();
  const cid = await seed(w);
  await assert.rejects(confirmReading(w.deps('sales'), 'sales', { cid, decision: 'confirm' }), (e) => e.code === 'FORBIDDEN');
  const r = await confirmReading(w.deps('legal'), 'legal', { cid, decision: 'confirm' });
  assert.deepEqual([r.status, r.changed, r.rev], ['CONFIRMED', true, 2]);
  const again = await confirmReading(w.deps('legal'), 'legal', { cid, decision: 'confirm' });
  assert.equal(again.changed, false);
  const head = await readHead(w.store);
  assert.equal(head.commitments.find((c) => c.id === cid).status, 'CONFIRMED');
  const d = await w.store.get('commitment', cid);
  assert.equal(d.reviewedBy, 'legal');
  const dis = await confirmReading(w.deps('legal'), 'legal', { cid, decision: 'dismiss' });
  assert.equal(dis.status, 'DISMISSED');
  await assert.rejects(confirmReading(w.deps('legal'), 'legal', { cid, decision: 'maybe' }), (e) => e.code === 'INVALID_INPUT');
});

test('a caller who cannot view every source gets NOT_FOUND, even the owner', async () => {
  const w = world({ hidden: { legal: new Set(['p:555']) } });
  const cid = await seed(w);
  await assert.rejects(confirmReading(w.deps('legal'), 'legal', { cid, decision: 'confirm' }), (e) => e.code === 'NOT_FOUND');
});

test('levers: owner only, confirmed only, bounded, survive source sync', async () => {
  const w = world();
  const cid = await seed(w);
  await assert.rejects(declareLever(w.deps('legal'), 'legal', { cid, strength: 'NEGOTIABLE', flex: 3 }), (e) => e.code === 'INVALID_INPUT', 'unconfirmed reading');
  await confirmReading(w.deps('legal'), 'legal', { cid, decision: 'confirm' });
  await assert.rejects(declareLever(w.deps('sales'), 'sales', { cid, strength: 'NEGOTIABLE', flex: 3 }), (e) => e.code === 'FORBIDDEN');
  for (const bad of [0, 366, 1.5, -1]) await assert.rejects(declareLever(w.deps('legal'), 'legal', { cid, strength: 'NEGOTIABLE', flex: bad }), (e) => e.code === 'INVALID_INPUT');
  await assert.rejects(declareLever(w.deps('legal'), 'legal', { cid, strength: 'NEGOTIABLE', flex: 3, cost: 0 }), (e) => e.code === 'INVALID_INPUT');
  const r = await declareLever(w.deps('legal'), 'legal', { cid, strength: 'NEGOTIABLE', flex: 3, cost: 2 });
  assert.deepEqual([r.strength, r.flex, r.cost, r.changed], ['NEGOTIABLE', 3, 2, true]);
  let h = (await readHead(w.store)).commitments.find((c) => c.id === cid);
  assert.deepEqual([h.strength, h.flex, h.cost], ['NEGOTIABLE', 3, 2]);
  // Jira field lever by its owner, then a source sync of a new value keeps the lever.
  await declareLever(w.deps('sales'), 'sales', { cid: 'j:902:due', strength: 'NEGOTIABLE', flex: 7, cost: 3 });
  await applyUpdates(w.deps('app'), [{ cid: 'j:902:due', value: '2027-02-02', fingerprint: 'f2', sourceVersion: 2 }]);
  h = (await readHead(w.store)).commitments.find((c) => c.id === 'j:902:due');
  assert.deepEqual([h.value, h.strength, h.flex, h.cost], ['2027-02-02', 'NEGOTIABLE', 7, 3]);
  const hard = await declareLever(w.deps('sales'), 'sales', { cid: 'j:902:due', strength: 'HARD' });
  assert.deepEqual([hard.strength, hard.flex, hard.cost], ['HARD', 0, 1]);
});

test('the deadline owner marks a promise; only deadlines; the verdict then measures the gap', async () => {
  const w = world();
  const cid = await seed(w);
  await assert.rejects(markPromise(w.deps('legal'), 'legal', { cid: 'j:902:due', promise: true }), (e) => e.code === 'FORBIDDEN');
  await confirmReading(w.deps('legal'), 'legal', { cid, decision: 'confirm' });
  await assert.rejects(markPromise(w.deps('legal'), 'legal', { cid, promise: true }), (e) => e.code === 'INVALID_INPUT', 'not a deadline');
  const r = await markPromise(w.deps('sales'), 'sales', { cid: 'j:902:due', promise: true });
  assert.deepEqual([r.promise, r.changed], [true, true]);
  assert.equal((await readHead(w.store)).commitments.find((c) => c.id === 'j:902:due').promise, true);
  assert.equal((await markPromise(w.deps('sales'), 'sales', { cid: 'j:902:due', promise: true })).changed, false);
  await markPromise(w.deps('sales'), 'sales', { cid: 'j:902:due', promise: false });
  assert.equal((await readHead(w.store)).commitments.find((c) => c.id === 'j:902:due').promise, undefined);
});
