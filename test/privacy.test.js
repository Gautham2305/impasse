import { test } from 'node:test';
import assert from 'node:assert/strict';
import { world } from './support.js';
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
