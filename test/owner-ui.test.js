// The page's owner-action rules, and that the model it gets marks ownership
// without sending account ids.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ownerActions, ownedByCaller } from '../static/app/src/owner.js';
import { clientModel } from '../src/services/status.js';

const c = (o) => ({ id: 'x', kind: 'PRECEDENCE', status: 'CONFIRMED', mine: true, source: { type: 'text' }, ...o });

test('owner actions follow the server rules', () => {
  assert.deepEqual(ownerActions(c({ mine: false })), { confirm: false, dismiss: false, lever: false, promise: false, note: null });
  assert.deepEqual(ownerActions(c({ status: 'UNCONFIRMED' })), { confirm: true, dismiss: true, lever: false, promise: false, note: null });
  const unit = ownerActions(c({ status: 'UNCONFIRMED' }), ['UNSUPPORTED_UNIT']);
  assert.deepEqual([unit.confirm, unit.dismiss], [false, true]);
  assert.match(unit.note, /calendar days/);
  assert.equal(ownerActions(c({ status: 'UNCONFIRMED', source: { type: 'jira-field' } })).confirm, false, 'only page text needs confirming');
  assert.deepEqual([ownerActions(c({ kind: 'DEADLINE', source: { type: 'jira-field' } })).promise, ownerActions(c({ kind: 'DURATION' })).promise], [true, false]);
  assert.equal(ownerActions(c({ source: { type: 'jira-field' } })).dismiss, false);
  for (const status of ['DISMISSED', 'SOURCE_DELETED']) assert.equal(ownerActions(c({ status })).lever, false, status);
});

test('the list holds only live commitments the caller owns, readings to confirm first', () => {
  const list = ownedByCaller([c({ id: 'a' }), c({ id: 'b', status: 'UNCONFIRMED' }), c({ id: 'd', status: 'DISMISSED' }), c({ id: 'e', mine: false })]);
  assert.deepEqual(list.map((x) => x.id), ['b', 'a']);
});

test('the client model marks the caller’s commitments and never carries account ids', () => {
  const m = { events: [], commitments: [
    { id: 'j:1:due', kind: 'DEADLINE', owner: { accountId: 'acct-alpha', name: 'Sam' } },
    { id: 'j:2:due', kind: 'DEADLINE', owner: { accountId: 'acct-beta' } },
    { id: 'j:3:due', kind: 'DEADLINE' },
  ] };
  const out = clientModel(m, 'acct-alpha');
  assert.deepEqual(out.commitments.map((x) => x.mine), [true, false, false]);
  assert.ok(!JSON.stringify(out).includes('acct-'));
  assert.deepEqual(clientModel(m).commitments.map((x) => x.mine), [false, false, false], 'no principal, nothing is "mine"');
});
