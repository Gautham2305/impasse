import { test } from 'node:test';
import assert from 'node:assert/strict';
import { world, seedAtlas } from './support.js';
import { issueCommitments, macroStatus, macroCid } from '../src/services/surfaces.js';

test('issue panel lists the visible commitments on an issue, with their scope verdicts', async () => {
  const w = world();
  await seedAtlas(w);
  const r = await issueCommitments(w.deps('viewer'), 'viewer', '10107');
  assert.ok(r.commitments.length >= 2);
  assert.ok(r.commitments.some((c) => /Legal approval/.test(c.text)));
  assert.equal(r.basis, 'caller_visible');
});

test('issue panel discloses nothing about an issue the caller cannot view (D0)', async () => {
  const w = world({ hidden: { outsider: new Set(['i:10107']) } });
  await seedAtlas(w);
  const r = await issueCommitments(w.deps('outsider'), 'outsider', '10107');
  assert.deepEqual(r.commitments, []);
  assert.deepEqual(r.scopes, []);
  assert.deepEqual(r.approvals, []);
});

test('macro status: unknown instance is not recorded; bad page id rejected', async () => {
  const w = world();
  await seedAtlas(w);
  assert.equal((await macroStatus(w.deps('viewer'), 'viewer', { pageId: '9001', localId: 'nope' })).recorded, false);
  assert.equal((await macroStatus(w.deps('viewer'), 'viewer', { pageId: 'x', localId: 'a' })).recorded, false);
  assert.match(macroCid('9001', 'abc'), /^c:9001:[0-9a-f]{12}$/);
});

test('issue panel approvals carry the state, whether the caller may approve, and the consequence (2026-12-22)', async () => {
  const { propose } = await import('../src/services/negotiation.js');
  const w = world();
  await seedAtlas(w);
  const p = await propose(w.deps('sample-sales'), 'sample-sales', { changes: [{ op: 'edit', cid: 'c:sample-legal:policy', value: 7 }, { op: 'edit', cid: 'jl:sample-2', value: -2 }] });
  const r = await issueCommitments(w.deps('sample-legal'), 'sample-legal', '10107');
  const a = r.approvals.find((x) => x.proposalId === p.proposalId);
  assert.ok(a, 'the owner sees the proposal on the work item');
  assert.equal(a.state, 'PENDING_APPROVAL');
  assert.equal(a.canApprove, true);
  assert.equal(a.cannotApproveReason, null);
  assert.equal(a.preview.feasibility, 'HOLDS');
  assert.ok(r.commitments.every((c) => typeof c.flex === 'number'));
});

test('issue panel never offers a blind approval (2026-12-22)', async () => {
  const { propose } = await import('../src/services/negotiation.js');
  // sample-legal can no longer view the page holding the commitment they own.
  const w = world({ hidden: { 'sample-legal': new Set(['p:9001']) } });
  await seedAtlas(w);
  await propose(w.deps('sample-sales'), 'sample-sales', { changes: [{ op: 'edit', cid: 'c:sample-legal:policy', value: 7 }, { op: 'edit', cid: 'jl:sample-2', value: -2 }] });
  const r = await issueCommitments(w.deps('sample-legal'), 'sample-legal', '10107');
  for (const a of r.approvals) {
    assert.equal(a.canApprove, false);
    assert.equal(a.bindingHash, null, 'no binding to approve with');
  }
});
