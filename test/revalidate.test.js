// Revalidation (blueprint §8, A2, A6.5): what happens to an accepted receipt
// when a source changes but the agreement can still hold.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { world, seedAtlas } from './support.js';
import { propose, approvalView, approve } from '../src/services/negotiation.js';
import { revalidate } from '../src/services/revalidate.js';
import { receiptStatus, checkMath } from '../src/services/receipts.js';
import { applyUpdates } from '../src/services/sync.js';
import { verifyReceipt } from '../tools/verify-receipt.mjs';
import { getReceipt } from '../src/services/receiptview.js';

async function accepted() {
  const w = world();
  await seedAtlas(w);
  const p = await propose(w.deps('sample-sales'), 'sample-sales', { scopeId: 'scope:atlas', changes: [{ op: 'edit', cid: 'c:sample-legal:policy', value: 7 }, { op: 'edit', cid: 'jl:sample-2', value: -2 }] });
  let last;
  for (const who of ['sample-legal', 'sample-marketing']) {
    const v = await approvalView(w.deps(who), who, p.proposalId);
    last = await approve(w.deps(who), who, { proposalId: p.proposalId, bindingHash: v.bindingHash, decision: 'approve' });
  }
  return { w, receiptId: last.receiptId };
}
const statusOf = async (w, id) => {
  const rec = await w.store.get('receipt', id);
  const current = new Map();
  for (const c of rec.body.commitments) current.set(c.id, await w.store.get('commitment', c.id));
  return receiptStatus(w.store, rec, current);
};
/** Engineering gets shorter: a material source change under which everything still holds. */
const shorten = (w) => applyUpdates(w.deps('app'), [{ cid: 'j:10101:est', value: 11, fingerprint: 'fp:est:2', sourceVersion: 2 }]);

test('an unchanged receipt is left alone; a missing one is skipped', async () => {
  const { w, receiptId } = await accepted();
  assert.deepEqual(await revalidate(w.deps('app'), receiptId), { status: 'CURRENT' });
  assert.deepEqual(await revalidate(w.deps('app'), 'rcpt:00000000000000000000000000'), { status: 'SKIPPED' });
});

test('stale but still feasible: a chained replacement supersedes the old receipt', async () => {
  const { w, receiptId } = await accepted();
  await shorten(w);
  const r = await revalidate(w.deps('app'), receiptId);
  assert.equal(r.status, 'SUPERSEDED');
  const old = await w.store.get('receipt', receiptId);
  const next = await w.store.get('receipt', r.receiptId);
  assert.deepEqual([old.lifecycle, old.supersededBy], ['SUPERSEDED', r.receiptId]);
  assert.equal(next.body.prevReceiptHash, old.contentHash);
  assert.equal(checkMath(next.body), 'PROVEN');
  const s = await statusOf(w, r.receiptId);
  assert.deepEqual([s.integrity, s.math, s.freshness, s.lifecycle], ['VALID', 'PROVEN', 'CURRENT', 'ACTIVE']);
  assert.equal((await statusOf(w, receiptId)).valid, false, 'the superseded receipt is no longer valid');
  // Pinned to the installation's published key, as the admin page lists it.
  const { publicKeys } = await import('../src/services/keyring.js');
  const [key] = (await publicKeys(w.store)).filter((k) => k.active);
  const out = verifyReceipt((await getReceipt(w.deps('sample-sales'), 'sample-sales', r.receiptId)).export, key.publicKey);
  assert.deepEqual([out.integrity, out.math], ['VALID', 'PROVEN']);
  assert.deepEqual(await revalidate(w.deps('app'), receiptId), { status: 'SKIPPED' });
});

test('approvals are carried only where the binding is unchanged; the rest need re-approval (A2)', async () => {
  const { w, receiptId } = await accepted();
  await shorten(w);
  const r = await revalidate(w.deps('app'), receiptId);
  const next = await w.store.get('receipt', r.receiptId);
  const carried = next.body.approvals.map((a) => a.accountId);
  assert.deepEqual([...carried, ...r.needsReapproval].sort(), ['sample-legal', 'sample-marketing'], 'every approver is one or the other');
  assert.ok(r.needsReapproval.length > 0, 'the earliest dates moved, so bindings differ');
  const s = await statusOf(w, r.receiptId);
  assert.equal(s.valid, false);
  assert.equal(s.authorization, 'NEEDS_REAPPROVAL');
  assert.deepEqual(s.needsReapprovalFrom, r.needsReapproval);
});

test('two revalidations of one receipt: one replacement, the other loses the compare-and-swap', async () => {
  const { w, receiptId } = await accepted();
  await shorten(w);
  const results = await Promise.all([revalidate(w.deps('app'), receiptId), revalidate(w.deps('app'), receiptId)]);
  assert.deepEqual(results.map((r) => r.status).sort(), ['RACED', 'SUPERSEDED']);
  assert.equal(w.store.dump('receipt').filter((r) => r.value.lifecycle === 'ACTIVE').length, 1);
});
