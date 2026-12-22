import { test } from 'node:test';
import assert from 'node:assert/strict';
import { world, seedAtlas } from './support.js';
import { privacyChecks, CLOSED_TEST } from '../src/handlers/harness-privacy.js';
import { ENTITIES } from '../src/store/entities.js';
import { readHead, snapshot } from '../src/store/ledger.js';
import { getReceipt } from '../src/services/receiptview.js';
import { sweep, runJob } from '../src/services/worker.js';
import { PRIVACY_KEY, CYCLE_MS, storedAccounts } from '../src/services/privacy.js';
import { mapIssues } from '../src/domain/sourcemap.js';
import { applyUpdates } from '../src/services/sync.js';

const NAME = 'Priya Example';
const issue = (id, key, extra = {}) => ({
  id, key,
  fields: {
    summary: 'Launch', duedate: '2027-02-01', timeoriginalestimate: 288000, updated: '2026-12-01T00:00:00.000Z',
    project: { key: 'SALES', name: 'Sales' }, status: { name: 'To Do', statusCategory: { key: 'new' } }, issuelinks: [],
    assignee: { accountId: 'acct-1', displayName: NAME, emailAddress: 'priya@example.com' },
    reporter: { accountId: 'acct-2', displayName: 'Rae Example' }, ...extra,
  },
});

test('people are stored as account IDs only: no display name or email reaches the ledger', async () => {
  const link = { id: '9', type: { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' }, outwardIssue: { id: '2', key: 'SALES-2' } };
  const m = mapIssues([issue('1', 'SALES-1', { issuelinks: [link] }), issue('2', 'SALES-2', { assignee: null })], { asOf: '2026-12-21' });
  const w = world();
  await applyUpdates(w.deps('app'), m.updates);
  const saved = JSON.stringify(['commitment', 'ledger', 'journal'].map((e) => w.store.dump(e)));
  assert.match(saved, /acct-1/);
  assert.match(saved, /acct-2/, 'the reporter owns an unassigned item');
  assert.doesNotMatch(saved, /Example|example\.com/);
});

test('a display name saved by an earlier version goes when the record is next saved, and the account ID stays', async () => {
  const { detailOp } = await import('../src/store/ledger.js');
  const op = detailOp({ id: 'j:1:due', rev: 2, owner: { accountId: 'acct-1', name: NAME, team: 'Sales' } }, 1);
  assert.deepEqual(op.value.owner, { accountId: 'acct-1', team: 'Sales' });
});

const closing = async (accounts) => accounts.filter((a) => a.accountId === CLOSED_TEST).map((a) => ({ accountId: a.accountId, status: 'closed' }));

test('a closed account is erased everywhere; receipts naming it are erased, others stay valid (harness self-test)', async () => {
  const w = world();
  const r = await privacyChecks((p) => w.deps(p), { report: closing });
  assert.ok(r.pass, JSON.stringify(r));
  for (const e of Object.keys(ENTITIES)) assert.ok(!JSON.stringify(w.store.dump(e)).includes(CLOSED_TEST), `${e} still names the closed account`);
  const erased = w.store.dump('receipt').find((x) => x.value.lifecycle === 'ERASED').value;
  assert.ok(erased.contentHash && erased.signature && !('body' in erased));
  // The site's journal stays contiguous and the ledger still reads consistently.
  const head = await readHead(w.store);
  assert.equal(w.store.dump('journal').length, head.version);
  assert.equal((await snapshot(w.store, head.commitments.map((c) => c.id))).details.size, head.commitments.length);
});

test('an erased receipt is not found by someone who could not see its sources', async () => {
  const w = world({ hidden: { outsider: ['i:10101', 'i:10102', 'i:10103', 'i:10188', 'p:9001'] } });
  await privacyChecks((p) => w.deps(p), { report: closing });
  const id = w.store.dump('receipt').find((x) => x.value.lifecycle === 'ERASED').key;
  await assert.rejects(getReceipt(w.deps('outsider'), 'outsider', id), (e) => e.code === 'NOT_FOUND');
});

test('reports run once per 7 days, report no placeholder or sample identity, and retry after a failure', async () => {
  const w = world();
  await seedAtlas(w);
  await applyUpdates(w.deps('app'), [{ cid: 'jl:sample-2', ownerId: 'acct-1', fingerprint: 'z', sourceVersion: 2 }]);
  const sent = [];
  let down = true;
  const reportPersonalData = async (a) => { if (down) throw Object.assign(new Error('x'), { code: 'REPORT_503' }); sent.push(a); return [{ accountId: 'acct-1', status: 'updated' }]; };
  const d = { ...w.deps('app'), reportPersonalData };
  const pushed = [];
  const push = async (k) => { if (k.startsWith('privacy:')) pushed.push(k); };
  await sweep(d, push);
  assert.equal(pushed.length, 1);
  assert.equal((await runJob(d, pushed[0], push)).failed, true);
  assert.equal(await w.store.get('settings', PRIVACY_KEY), undefined, 'a failed report does not count as done');
  down = false;
  w.advance(60_000);
  const r = await runJob(d, pushed[0], push);
  assert.deepEqual([r.outcome, r.reported, r.updated, r.closed], ['REPORTED', 1, 1, 0]);
  assert.deepEqual(sent[0].map((a) => a.accountId), ['acct-1']);
  assert.match(sent[0][0].updatedAt, /^\d{4}-\d\d-\d\dT[\d:.]+Z$/);
  pushed.length = 0;
  w.advance(CYCLE_MS - 3_600_000);
  await sweep(d, push);
  assert.equal(pushed.length, 0, 'not before the cycle ends');
  w.advance(3_600_000);
  await sweep(d, push);
  assert.equal(pushed.length, 1);
});

test('the report waits when storage is throttled, and reads no other ledger', async () => {
  const w = world();
  await seedAtlas(w);
  await applyUpdates(w.deps('app'), [{ cid: 'jl:sample-2', ownerId: 'acct-1', fingerprint: 'z', sourceVersion: 2 }]);
  await w.store.transact([{ op: 'set', entity: 'audit', key: 'l13run:aud:1', value: { at: 1, kind: 'x', principal: 'acct-other' } }]);
  let refusals = 2;
  const waits = [];
  const store = { ...w.store, list: async (...a) => { if (refusals-- > 0) throw Object.assign(new Error('x'), { code: 'RATE_LIMIT_EXCEEDED' }); return w.store.list(...a); } };
  const { holders } = await storedAccounts({ store, sleep: async (ms) => { waits.push(ms); } });
  assert.deepEqual([...holders.keys()], ['acct-1']);
  assert.deepEqual(waits, [10_000, 20_000]);
});
