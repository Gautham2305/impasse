import { test } from 'node:test';
import assert from 'node:assert/strict';
import { world, seedAtlas } from './support.js';
import { propose, approvalView, approve, accept, withdraw, expireProposals } from '../src/services/negotiation.js';
import { applyUpdates } from '../src/services/sync.js';
import { readHead } from '../src/store/ledger.js';

const resolve = [{ op: 'edit', cid: 'c:sample-legal:policy', value: 7 }, { op: 'edit', cid: 'jl:sample-2', value: -2 }];

async function view(w, who, id) {
  return approvalView(w.deps(who), who, id);
}

test('material rebase invalidates an approval; it is never carried silently', async () => {
  const w = world();
  await seedAtlas(w);
  const p = await propose(w.deps('sample-sales'), 'sample-sales', { changes: resolve });
  const lv = await view(w, 'sample-legal', p.proposalId);
  assert.equal((await approve(w.deps('sample-legal'), 'sample-legal', { proposalId: p.proposalId, bindingHash: lv.bindingHash, decision: 'approve' })).state, 'PENDING_APPROVAL');
  // Engineering estimate changes 12 → 11: Legal's consequences (earliest dates) change.
  await applyUpdates(w.deps('app'), [{ cid: 'j:10101:est', value: 11, fingerprint: 'fp2', sourceVersion: 2 }]);
  const mv = await view(w, 'sample-marketing', p.proposalId);
  const r = await approve(w.deps('sample-marketing'), 'sample-marketing', { proposalId: p.proposalId, bindingHash: mv.bindingHash, decision: 'approve' });
  assert.equal(r.state, 'PENDING_APPROVAL', 'not READY: Legal approval no longer binds');
  const stored = await w.store.get('proposal', p.proposalId);
  assert.ok(!stored.approvals['sample-legal'] || stored.state === 'PENDING_APPROVAL');
  // Legal re-reviews (new code) and approves → accepted.
  const lv2 = await view(w, 'sample-legal', p.proposalId);
  assert.notEqual(lv2.bindingHash, lv.bindingHash);
  const stale = await approve(w.deps('sample-legal'), 'sample-legal', { proposalId: p.proposalId, bindingHash: lv.bindingHash, decision: 'approve' });
  assert.equal(stale.code, 'BINDING_CHANGED');
  const ok = await approve(w.deps('sample-legal'), 'sample-legal', { proposalId: p.proposalId, bindingHash: lv2.bindingHash, decision: 'approve' });
  assert.equal(ok.state, 'ACCEPTED');
});

test('non-material change elsewhere keeps approvals', async () => {
  const w = world();
  await seedAtlas(w);
  const p = await propose(w.deps('sample-sales'), 'sample-sales', { changes: resolve });
  const lv = await view(w, 'sample-legal', p.proposalId);
  await approve(w.deps('sample-legal'), 'sample-legal', { proposalId: p.proposalId, bindingHash: lv.bindingHash, decision: 'approve' });
  // Unrelated component appears.
  await applyUpdates(w.deps('app'), [{ cid: 'j:777:due', commitment: { kind: 'DEADLINE', subject: { event: 'e:777:f' }, value: '2027-09-01', strength: 'HARD', status: 'CONFIRMED', src: 'i:777', owner: { accountId: 'x' } }, event: [{ id: 'e:777:s', kind: 'start', task: '777', label: 'x' }, { id: 'e:777:f', kind: 'finish', task: '777', label: 'x' }], fingerprint: 'f', sourceVersion: 1 }]);
  const lv2 = await view(w, 'sample-legal', p.proposalId);
  assert.equal(lv2.bindingHash, lv.bindingHash);
  const mv = await view(w, 'sample-marketing', p.proposalId);
  assert.equal((await approve(w.deps('sample-marketing'), 'sample-marketing', { proposalId: p.proposalId, bindingHash: mv.bindingHash, decision: 'approve' })).state, 'ACCEPTED');
});

test('owner change on a commitment invalidates pending approvals bound to it (A6.5)', async () => {
  const w = world();
  await seedAtlas(w);
  const p = await propose(w.deps('sample-sales'), 'sample-sales', { changes: resolve });
  const lv = await view(w, 'sample-legal', p.proposalId);
  await applyUpdates(w.deps('app'), [{ cid: 'jl:sample-2', ownerId: 'sample-marketing-2', sourceVersion: 2 }]);
  const lv2 = await view(w, 'sample-legal', p.proposalId);
  assert.notEqual(lv2.bindingHash, lv.bindingHash);
});

test('additions-only agent commitment: proposer accepts directly; idempotent; two-agent race', async () => {
  const w = world();
  await seedAtlas(w, { mutateModel: (m) => { m.commitments.find((c) => c.id === 'c:sample-legal:policy').value = 7; m.commitments.find((c) => c.id === 'jl:sample-2').value = -2; } });
  const A = await propose(w.deps('agent-a'), 'agent-a', { changes: [{ op: 'add', commitment: { kind: 'DURATION', subject: { task: '10112' }, value: 7 } }], channel: 'mcp', declaredAgent: 'Docs bot' });
  const B = await propose(w.deps('agent-b'), 'agent-b', { changes: [{ op: 'add', commitment: { kind: 'PRECEDENCE', subject: { from: 'e:10101:f', to: 'e:10112:s' }, value: 2 } }], channel: 'mcp' });
  assert.equal(A.preview.feasibility, 'HOLDS');
  assert.equal(B.preview.feasibility, 'HOLDS');
  const [ra, rb] = await Promise.all([accept(w.deps('agent-a'), 'agent-a', { proposalId: A.proposalId, channel: 'mcp' }), accept(w.deps('agent-b'), 'agent-b', { proposalId: B.proposalId, channel: 'mcp' })]);
  const codes = [ra.code, rb.code].sort();
  assert.deepEqual(codes, ['CONFLICTED', 'OK']);
  const loser = ra.code === 'CONFLICTED' ? ra : rb;
  assert.ok(loser.proof.lines.length >= 4, 'visible proof disclosed to the loser');
  const winner = ra.code === 'OK' ? { r: ra, id: A.proposalId, who: 'agent-a' } : { r: rb, id: B.proposalId, who: 'agent-b' };
  const again = await accept(w.deps(winner.who), winner.who, { proposalId: winner.id });
  assert.equal(again.receiptId, winner.r.receiptId);
  assert.ok(again.idempotent);
});

test('restricted conflict discloses nothing and is rate-limited (A4)', async () => {
  const hidden = { outsider: new Set(['i:10101', 'i:10107', `p:9001`]) };
  const w = world({ hidden });
  await seedAtlas(w, { mutateModel: (m) => { m.commitments.find((c) => c.id === 'c:sample-legal:policy').value = 7; m.commitments.find((c) => c.id === 'jl:sample-2').value = -2; } });
  const results = [];
  for (let i = 0; i < 6; i++) {
    const p = await propose(w.deps('outsider'), 'outsider', { changes: [{ op: 'add', commitment: { kind: 'DURATION', subject: { task: '10112' }, value: 9 + i } }] });
    assert.equal(p.preview.feasibility, 'HOLDS', 'caller-visible preview cannot see the conflict');
    assert.equal(p.preview.authoritative, false);
    results.push(await accept(w.deps('outsider'), 'outsider', { proposalId: p.proposalId }));
  }
  for (const r of results.slice(0, 5)) {
    assert.equal(r.code, 'CONFLICTED_RESTRICTED');
    const text = JSON.stringify(r);
    assert.doesNotMatch(text, /\d/, 'no numbers, ids, dates or counts');
    assert.doesNotMatch(text, /10101|LEGAL|PLAT|sample-/);
    assert.equal(r.proof, undefined);
  }
  assert.equal(results[5].code, 'RATE_LIMITED');
  const audits = w.store.dump('audit');
  assert.equal(audits.length, 6);
});

test('authorization guards: participants only, HARD edits refused, oracle failure fails closed, unauthenticated refused', async () => {
  const w = world({ failFor: new Set(['flaky']) });
  await seedAtlas(w);
  const p = await propose(w.deps('sample-sales'), 'sample-sales', { changes: resolve });
  await assert.rejects(accept(w.deps('stranger'), 'stranger', { proposalId: p.proposalId }), (e) => e.code === 'NOT_FOUND');
  await assert.rejects(approvalView(w.deps('stranger'), 'stranger', p.proposalId), (e) => e.code === 'NOT_FOUND');
  await assert.rejects(propose(w.deps('sample-sales'), 'sample-sales', { changes: [{ op: 'edit', cid: 'j:10101:est', value: 10 }] }), (e) => e.code === 'INVALID_INPUT' && /HARD/.test(e.message));
  await assert.rejects(propose(w.deps('flaky'), 'flaky', { changes: resolve }), (e) => e.code === 'SOURCE_AUTH_UNAVAILABLE');
  await assert.rejects(propose(w.deps(''), '', { changes: resolve }), (e) => e.code === 'UNAUTHENTICATED');
  await assert.rejects(propose(w.deps('sample-sales'), 'sample-sales', { changes: Array.from({ length: 13 }, () => resolve[0]) }), (e) => e.code === 'INVALID_INPUT');
  await assert.rejects(propose(w.deps('sample-sales'), 'sample-sales', { changes: [{ op: 'edit', cid: 'jl:sample-2', value: 1.5 }] }), (e) => e.code === 'INVALID_INPUT');
});

test('decline, withdraw, expiry are CAS transitions; accept after them is refused', async () => {
  const w = world();
  await seedAtlas(w);
  const p1 = await propose(w.deps('sample-sales'), 'sample-sales', { changes: resolve });
  assert.equal((await approve(w.deps('sample-legal'), 'sample-legal', { proposalId: p1.proposalId, decision: 'decline' })).state, 'DECLINED');
  assert.equal((await accept(w.deps('sample-sales'), 'sample-sales', { proposalId: p1.proposalId })).code, 'NEEDS_APPROVAL');
  const p2 = await propose(w.deps('sample-sales'), 'sample-sales', { changes: resolve });
  assert.equal((await withdraw(w.deps('sample-sales'), 'sample-sales', p2.proposalId)).state, 'WITHDRAWN');
  const p3 = await propose(w.deps('sample-sales'), 'sample-sales', { changes: resolve });
  w.advance(15 * 24 * 3600 * 1000);
  assert.equal(await expireProposals(w.deps('app')), 1);
  assert.equal((await w.store.get('proposal', p3.proposalId)).state, 'EXPIRED');
  const head = await readHead(w.store);
  assert.equal(head.commitments.find((c) => c.id === 'c:sample-legal:policy').value, 10, 'nothing changed');
});

test('idempotency key returns the same proposal', async () => {
  const w = world();
  await seedAtlas(w);
  const a = await propose(w.deps('sample-sales'), 'sample-sales', { changes: resolve, idempotencyKey: 'k1' });
  const b = await propose(w.deps('sample-sales'), 'sample-sales', { changes: resolve, idempotencyKey: 'k1' });
  assert.equal(a.proposalId, b.proposalId);
  assert.ok(b.idempotent);
});

test('no blind approvals: an owner who cannot view their own changed commitment cannot approve it (2026-12-21)', async () => {
  // sample-legal owns the policy commitment; its page is hidden from them after the proposal.
  const w = world({ hidden: { 'sample-legal': new Set(['p:9001']) } });
  await seedAtlas(w);
  const p = await propose(w.deps('sample-sales'), 'sample-sales', { changes: resolve });
  const lv = await view(w, 'sample-legal', p.proposalId);
  assert.equal(lv.youMustApprove, true);
  assert.equal(lv.canApprove, false);
  assert.equal(lv.bindingHash, null, 'no binding to approve with');
  assert.match(lv.cannotApproveReason, /can't view/);
  assert.equal(lv.includesChangesYouCannotView, true);
  const mv = await view(w, 'sample-marketing', p.proposalId);
  const forged = await approve(w.deps('sample-legal'), 'sample-legal', { proposalId: p.proposalId, bindingHash: mv.bindingHash, decision: 'approve' });
  assert.equal(forged.code, 'CANNOT_VIEW_CHANGE');
  const stored = await w.store.get('proposal', p.proposalId);
  assert.ok(!stored.approvals['sample-legal'], 'nothing recorded');
  assert.equal((await approve(w.deps('sample-legal'), 'sample-legal', { proposalId: p.proposalId, decision: 'decline' })).state, 'DECLINED', 'declining is always possible');
});

test('approval view never shows an addition anchored on an event the approver cannot view (2026-12-21)', async () => {
  const w = world({ hidden: { 'sample-legal': new Set(['i:10103']) } });
  await seedAtlas(w);
  const changes = [{ op: 'edit', cid: 'c:sample-legal:policy', value: 7 }, { op: 'add', commitment: { kind: 'DEADLINE', subject: { event: 'e:10103:f' }, value: '2027-06-01' } }];
  const p = await propose(w.deps('sample-sales'), 'sample-sales', { changes });
  const lv = await view(w, 'sample-legal', p.proposalId);
  assert.equal(lv.includesChangesYouCannotView, true);
  assert.ok(!JSON.stringify(lv.changes).includes('10103'), 'hidden issue id not disclosed');
  assert.equal(lv.canApprove, true, 'the approver can still view the change they own');
});
