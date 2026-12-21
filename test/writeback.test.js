import { test } from 'node:test';
import assert from 'node:assert/strict';
import { world } from './support.js';
import { seedSample } from '../src/fixtures/seed.js';
import { propose, approvalView, approve } from '../src/services/negotiation.js';
import { applyToJira, decide, fieldSpec } from '../src/services/writeback.js';
import { overall } from '../src/services/outbox.js';
import { getReceipt } from '../src/services/receiptview.js';
import { applyUpdates } from '../src/services/sync.js';
import { fieldFingerprint } from '../src/domain/sourcemap.js';
import { checkFreshness } from '../src/services/receipts.js';

/** A fake Jira for one issue's fields, as the user sees them. */
function fakeJira(initial, { canEdit = true, write = 'OK', onWrite } = {}) {
  const fields = { ...initial };
  const calls = { writes: 0, reads: 0 };
  return {
    fields,
    calls,
    canEdit: async () => canEdit,
    read: async () => { calls.reads++; return { ...fields }; },
    write: async (_id, f) => {
      calls.writes++;
      onWrite?.(fields, f);
      if (write === 'OK' || write === 'AMBIGUOUS_APPLIED') {
        if (f.duedate) fields.duedate = f.duedate;
        if (f.timetracking) fields.timeoriginalestimate = parseInt(f.timetracking.originalEstimate, 10) * 3600;
      }
      return write === 'AMBIGUOUS_APPLIED' ? 'AMBIGUOUS' : write;
    },
  };
}

const due = { cid: 'j:10101:due', issueId: '10101', kind: 'due', from: '2027-01-20', to: '2027-01-22' };

test('A5 decide: already set → APPLIED with no write; changed since accept → CONFLICT, never written', async () => {
  const j1 = fakeJira({ duedate: '2027-01-22' });
  assert.deepEqual(await decide(j1, due, null), { state: 'APPLIED', reason: 'ALREADY_SET' });
  assert.equal(j1.calls.writes, 0);
  const j2 = fakeJira({ duedate: '2027-01-25' });
  assert.equal((await decide(j2, due, null)).state, 'CONFLICT');
  assert.equal(j2.calls.writes, 0);
});

test('A5 decide: lost edit permission blocks the write', async () => {
  const j = fakeJira({ duedate: '2027-01-20' }, { canEdit: false });
  assert.deepEqual(await decide(j, due, null), { state: 'FORBIDDEN', reason: 'NO_EDIT_PERMISSION' });
  assert.equal(j.calls.writes, 0);
});

test('A5 decide: write then read back; ambiguous writes resolved only by read-back', async () => {
  const ok = fakeJira({ duedate: '2027-01-20' });
  assert.equal((await decide(ok, due, null)).state, 'APPLIED');
  assert.equal(ok.fields.duedate, '2027-01-22');
  const amb = fakeJira({ duedate: '2027-01-20' }, { write: 'AMBIGUOUS_APPLIED' });
  assert.deepEqual(await decide(amb, due, null), { state: 'APPLIED', reason: 'CONFIRMED_BY_READ_BACK' });
  const lost = fakeJira({ duedate: '2027-01-20' }, { write: 'AMBIGUOUS' });
  assert.deepEqual(await decide(lost, due, null), { state: 'FAILED', reason: 'NOT_WRITTEN' });
  assert.equal(lost.calls.writes, 1, 'no blind retry');
  const race = fakeJira({ duedate: '2027-01-20' }, { write: 'AMBIGUOUS', onWrite: (f) => { f.duedate = '2027-03-01'; } });
  assert.equal((await decide(race, due, null)).state, 'CONFLICT');
  const notOnScreen = fakeJira({ duedate: '2027-01-20' }, { write: 'NOT_EDITABLE' });
  assert.equal((await decide(notOnScreen, due, null)).state, 'NOT_EDITABLE');
});

test('estimates are written as 8 h days and read back with the same rule as discovery', async () => {
  const spec = fieldSpec('est', null);
  assert.deepEqual(spec.set(7), { timetracking: { originalEstimate: '56h' } });
  assert.equal(spec.get({ timeoriginalestimate: 56 * 3600 }), 7);
  assert.equal(fieldSpec('start', null), null, 'start field unknown → not writable');
  const j = fakeJira({ timeoriginalestimate: 12 * 8 * 3600 });
  assert.equal((await decide(j, { cid: 'j:10101:est', issueId: '10101', kind: 'est', from: 12, to: 10 }, null)).state, 'APPLIED');
  assert.equal(j.fields.timeoriginalestimate, 10 * 8 * 3600);
});

test('write-back badge is separate from validity and aggregates honestly', () => {
  assert.equal(overall([]), 'NOT_REQUESTED');
  assert.equal(overall(['APPLIED', 'APPLIED']), 'APPLIED');
  assert.equal(overall(['APPLIED', 'CONFLICT']), 'PARTIAL');
  assert.equal(overall(['APPLIED', 'AMBIGUOUS']), 'AMBIGUOUS');
  assert.equal(overall(['FORBIDDEN']), 'FAILED');
});

test('a source written back to exactly the agreed value keeps the receipt CURRENT; any other change is STALE', () => {
  const c = { id: 'j:10101:due', kind: 'DEADLINE', subject: { event: 'e:10101:f' }, value: '2027-01-22', strength: 'NEGOTIABLE', flex: 5, cost: 1, status: 'CONFIRMED', promise: false, rev: 2, ownerId: 'o', fingerprint: 'old' };
  const d = { id: c.id, kind: c.kind, subject: c.subject, value: c.value, strength: c.strength, flex: 5, cost: 1, status: 'CONFIRMED', promise: false, rev: 3, owner: { accountId: 'o' }, fingerprint: fieldFingerprint(c.id, c.value) };
  assert.equal(checkFreshness({ commitments: [c] }, new Map([[c.id, d]])).status, 'CURRENT');
  assert.equal(checkFreshness({ commitments: [c] }, new Map([[c.id, { ...d, owner: { accountId: 'x' } }]])).status, 'STALE', 'owner change');
  assert.equal(checkFreshness({ commitments: [c] }, new Map([[c.id, { ...d, fingerprint: fieldFingerprint(c.id, '2027-01-23'), value: '2027-01-23' }]])).status, 'STALE', 'different value');
  assert.equal(checkFreshness({ commitments: [{ ...c, id: 'jl:5' }] }, new Map([['jl:5', { ...d, id: 'jl:5' }]])).status, 'STALE', 'links cannot be aligned');
});

/** A Jira-field agreement: make the Atlas Engineering estimate negotiable, then propose 12 → 7 (closes the 5-day gap). */
async function fieldAgreement() {
  const w = world();
  await seedSample(w.deps('app'), { mutateModel: (m) => { const c = m.commitments.find((x) => x.id === 'j:10101:est'); c.strength = 'NEGOTIABLE'; c.flex = 5; } });
  const owner = (await w.store.get('commitment', 'j:10101:est')).owner.accountId;
  const p = await propose(w.deps('proposer'), 'proposer', { changes: [{ op: 'edit', cid: 'j:10101:est', value: 7 }] });
  const v = await approvalView(w.deps(owner), owner, p.proposalId);
  const r = await approve(w.deps(owner), owner, { proposalId: p.proposalId, bindingHash: v.bindingHash, decision: 'approve' });
  return { w, owner, p, r };
}

test('apply-to-jira end to end (in process): participants only, outbox CAS, idempotent, receipt stays valid after sync', async () => {
  const { w, owner, p, r } = await fieldAgreement();
  assert.equal(r.state, 'ACCEPTED', JSON.stringify(r));
  const jira = fakeJira({ timeoriginalestimate: 12 * 8 * 3600 });
  const deps = (who) => ({ ...w.deps(who), io: jira });
  await assert.rejects(applyToJira(deps('stranger'), 'stranger', { receiptId: r.receiptId }), (e) => ['FORBIDDEN', 'NOT_FOUND'].includes(e.code));
  const a = await applyToJira(deps(owner), owner, { receiptId: r.receiptId });
  assert.equal(a.writeBack, 'APPLIED');
  assert.equal(jira.calls.writes, 1);
  const again = await applyToJira(deps('proposer'), 'proposer', { receiptId: r.receiptId });
  assert.equal(again.writeBack, 'APPLIED');
  assert.equal(jira.calls.writes, 1, 'second click writes nothing');
  // Sync now observes the written value: receipt remains valid, write-back badge APPLIED.
  await applyUpdates(w.deps('app'), [{ cid: 'j:10101:est', value: 7, fingerprint: fieldFingerprint('j:10101:est', 7), sourceVersion: Date.now() }]);
  const view = await getReceipt(w.deps(owner), owner, r.receiptId);
  assert.equal(view.status.freshness, 'CURRENT');
  assert.equal(view.valid, true);
  assert.equal(view.status.writeBack, 'APPLIED');
  // Fields are named by their source label (issue key and field), never a raw id.
  assert.match(view.labels['j:10101:est'], /^[A-Z][A-Z0-9]+-\d+ · /);
  assert.ok(p.proposalId);
});

test('apply-to-jira refuses a receipt that is no longer valid, and a conflicting Jira value is never overwritten', async () => {
  const { w, owner, r } = await fieldAgreement();
  assert.equal(r.state, 'ACCEPTED');
  const jira = fakeJira({ timeoriginalestimate: 9 * 8 * 3600 }); // someone set 9 d meanwhile
  const res = await applyToJira({ ...w.deps(owner), io: jira }, owner, { receiptId: r.receiptId });
  assert.equal(res.fields[0].state, 'CONFLICT');
  assert.equal(jira.calls.writes, 0);
  assert.equal(res.writeBack, 'FAILED');
  // Source changes to another value: receipt STALE → not valid → apply refused.
  await applyUpdates(w.deps('app'), [{ cid: 'j:10101:est', value: 9, fingerprint: fieldFingerprint('j:10101:est', 9), sourceVersion: Date.now() }]);
  await assert.rejects(applyToJira({ ...w.deps(owner), io: fakeJira({ timeoriginalestimate: 12 * 8 * 3600 }) }, owner, { receiptId: r.receiptId }), (e) => e.code === 'NOT_VALID');
});
