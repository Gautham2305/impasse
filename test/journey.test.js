// A1 end-to-end journey (in-process, real services, in-memory store):
// discover → IMPOSSIBLE → resolution proposal → Legal + Marketing approvals →
// accept → HOLDS → receipt valid → source edit → STALE → BROKEN →
// second resolution accepted → receipt valid again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { world, seedAtlas } from './support.js';
import { readHead } from '../src/store/ledger.js';
import { visibleModel } from '../src/services/view.js';
import { compile } from '../src/domain/compile.js';
import { analyze } from '../src/domain/solver.js';
import { summarize } from '../src/domain/explain.js';
import { propose, approvalView, approve } from '../src/services/negotiation.js';
import { receiptStatus, statusLine } from '../src/services/receipts.js';
import { revalidate } from '../src/services/revalidate.js';
import { applyUpdates } from '../src/services/sync.js';

async function verdictFor(w, principal) {
  const d = w.deps(principal);
  const vm = await visibleModel(d.oracle, principal, await readHead(w.store));
  const g = compile(vm.model);
  return summarize(g, analyze(g));
}

async function statusOf(w, receiptId) {
  const rec = await w.store.get('receipt', receiptId);
  const current = new Map();
  for (const c of rec.body.commitments) current.set(c.id, await w.store.get('commitment', c.id));
  return receiptStatus(w.store, rec, current);
}

async function approveAs(w, principal, proposalId) {
  const d = w.deps(principal);
  const view = await approvalView(d, principal, proposalId);
  assert.ok(view.youMustApprove);
  assert.match(view.bindingCode, /^[0-9A-Z]{4}-[0-9A-Z]{4}$/);
  return approve(d, principal, { proposalId, bindingHash: view.bindingHash, decision: 'approve', channel: principal === 'sample-marketing' ? 'rovo' : 'ui' });
}

test('Atlas journey: impossible → negotiated → valid → stale → broken → re-resolved', async () => {
  const w = world();
  await seedAtlas(w);

  const v0 = await verdictFor(w, 'sample-sales');
  assert.equal(v0.feasibility, 'IMPOSSIBLE');
  assert.equal(v0.promise.gapDays, 5);

  const p = await propose(w.deps('sample-sales'), 'sample-sales', {
    scopeId: 'scope:atlas',
    changes: [{ op: 'edit', cid: 'c:sample-legal:policy', value: 7 }, { op: 'edit', cid: 'jl:sample-2', value: -2 }],
    assumptions: ['Legal can review in 7 days with the pre-filled checklist'],
  });
  assert.equal(p.state, 'PENDING_APPROVAL');
  assert.deepEqual(p.requiredApprovers, ['sample-legal', 'sample-marketing']);
  assert.equal(p.preview.feasibility, 'HOLDS');
  assert.equal(p.preview.basis, 'caller_visible');
  assert.equal(p.preview.authoritative, false);

  const a1 = await approveAs(w, 'sample-legal', p.proposalId);
  assert.equal(a1.state, 'PENDING_APPROVAL');
  const a2 = await approveAs(w, 'sample-marketing', p.proposalId);
  assert.equal(a2.state, 'ACCEPTED');
  assert.equal(a2.basis, 'authoritative');
  const receiptId = a2.receiptId;

  assert.equal((await verdictFor(w, 'sample-sales')).feasibility, 'HOLDS');
  let s = await statusOf(w, receiptId);
  assert.deepEqual([s.integrity, s.math, s.authorization, s.freshness, s.lifecycle, s.valid], ['VALID', 'PROVEN', 'APPROVED', 'CURRENT', 'ACTIVE', true]);
  assert.equal(statusLine(s), 'Valid');

  // Engineering start moves Jan 8 → Jan 10 in Jira.
  await applyUpdates(w.deps('app'), [{ cid: 'j:10101:start', value: '2027-01-10', fingerprint: 'fp:start:2', sourceVersion: 2 }]);
  s = await statusOf(w, receiptId);
  assert.equal(s.freshness, 'STALE');
  assert.equal(s.valid, false);
  assert.notEqual(statusLine(s), 'Valid');

  const rv = await revalidate(w.deps('app'), receiptId);
  assert.equal(rv.status, 'BROKEN');
  assert.ok(rv.proofCids.includes('j:10101:start'));
  s = await statusOf(w, receiptId);
  assert.equal(s.lifecycle, 'BROKEN');
  assert.equal((await verdictFor(w, 'sample-sales')).feasibility, 'IMPOSSIBLE');

  // Second resolution on the already-broken component (A1): Sales moves the promise.
  const p2 = await propose(w.deps('sample-sales'), 'sample-sales', { scopeId: 'scope:atlas', changes: [{ op: 'edit', cid: 'j:10188:due', value: '2027-02-03' }] });
  assert.deepEqual(p2.requiredApprovers, ['sample-sales']);
  const a3 = await approveAs(w, 'sample-sales', p2.proposalId);
  assert.equal(a3.state, 'ACCEPTED');
  s = await statusOf(w, a3.receiptId);
  assert.equal(s.valid, true);
  const rec2 = await w.store.get('receipt', a3.receiptId);
  const scope = await w.store.get('scope', 'scope:atlas');
  assert.equal(scope.lastReceiptHash, rec2.contentHash, 'receipt chain per scope');
  assert.equal(rec2.body.prevReceiptHash, (await w.store.get('receipt', receiptId)).contentHash);
});
