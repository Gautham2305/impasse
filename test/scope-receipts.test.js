// A receipt must stay reachable from its analysis after the approval screen is gone, and
// only for people who may view everything it covers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { world, seedAtlas, LEGAL_PAGE } from './support.js';
import { propose, approvalView, approve } from '../src/services/negotiation.js';
import { getReceipt, scopeReceipts } from '../src/services/receiptview.js';

async function agree(w, me, changes) {
  const p = await propose(w.deps(me), me, { scopeId: 'scope:atlas', changes, assumptions: [] });
  let r = null;
  for (const who of p.requiredApprovers) {
    const v = await approvalView(w.deps(who), who, p.proposalId);
    r = await approve(w.deps(who), who, { proposalId: p.proposalId, bindingHash: v.bindingHash, decision: 'approve' });
  }
  assert.equal(r.state, 'ACCEPTED');
  return r.receiptId;
}

test('an analysis lists its agreements newest first, with the same status as the receipt itself', async () => {
  const w = world();
  await seedAtlas(w);
  const me = 'sample-sales';
  assert.deepEqual((await scopeReceipts(w.deps(me), me, 'scope:atlas')).receipts, []);
  const first = await agree(w, me, [{ op: 'edit', cid: 'c:sample-legal:policy', value: 7 }, { op: 'edit', cid: 'jl:sample-2', value: -2 }]);
  assert.deepEqual((await scopeReceipts(w.deps(me), me, 'scope:atlas')).receipts.map((r) => [r.receiptId, r.valid]), [[first, true]]);
  w.advance(1000);
  const second = await agree(w, me, [{ op: 'edit', cid: 'jl:sample-2', value: -3 }]);
  const both = (await scopeReceipts(w.deps(me), me, 'scope:atlas')).receipts;
  assert.deepEqual(both.map((r) => [r.receiptId, r.valid]), [[second, true], [first, false]]);
  assert.equal(both[1].statusLine, (await getReceipt(w.deps(me), me, first)).statusLine);
});

test('an agreement covering something the caller cannot open is left out, for that caller only', async () => {
  const w = world({ hidden: { 'sample-mkt-viewer': new Set([`p:${LEGAL_PAGE}`]) } });
  await seedAtlas(w);
  const me = 'sample-sales';
  await agree(w, me, [{ op: 'edit', cid: 'c:sample-legal:policy', value: 7 }, { op: 'edit', cid: 'jl:sample-2', value: -2 }]);
  assert.deepEqual((await scopeReceipts(w.deps('sample-mkt-viewer'), 'sample-mkt-viewer', 'scope:atlas')).receipts, []);
  assert.equal((await scopeReceipts(w.deps('sample-other'), 'sample-other', 'scope:atlas')).receipts.length, 1);
  await assert.rejects(scopeReceipts(w.deps(me), me, 'scope:nope'), (e) => e.code === 'NOT_FOUND');
});
