// Blueprint §14.1: 200 random interleavings of concurrent accepts, source syncs,
// approvals, declines and expiry. In-memory CE double: evidence about our logic
// only, never about Forge (A7).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { world, seedAtlas } from './support.js';
import { rng } from './helpers.js';
import { propose, approvalView, approve, accept, withdraw, PROPOSAL_TTL_MS } from '../src/services/negotiation.js';
import { applyUpdates } from '../src/services/sync.js';
import { readHead } from '../src/store/ledger.js';
import { checkMath } from '../src/services/receipts.js';

const TERMINAL_OK = new Set(['ACCEPTED', 'PENDING_APPROVAL', 'READY', 'CONFLICTED', 'DECLINED', 'WITHDRAWN', 'EXPIRED', 'INVALIDATED']);

test('200 random interleavings keep the ledger and its receipts consistent', async () => {
  const seen = new Map();
  for (let seed = 1; seed <= 200; seed++) {
    const r = rng(seed);
    const w = world();
    await seedAtlas(w);
    const make = (who, changes) => propose(w.deps(who), who, { scopeId: 'scope:atlas', changes });
    const proposals = [
      await make('sample-sales', [{ op: 'edit', cid: 'c:sample-legal:policy', value: 7 }, { op: 'edit', cid: 'jl:sample-2', value: -2 }]),
      await make('sample-sales', [{ op: 'edit', cid: 'j:10188:due', value: r.chance(0.5) ? '2027-02-06' : '2027-02-09' }]),
    ];
    w.store.hooks.beforeTransact = async () => {
      for (let k = r.int(0, 3); k > 0; k--) await new Promise((res) => setImmediate(res));
    };
    const act = async (fn) => {
      try {
        const out = await fn();
        seen.set(out?.code ?? 'OK', (seen.get(out?.code ?? 'OK') ?? 0) + 1);
      } catch (e) {
        // Only the service's own refusals are acceptable outcomes.
        assert.ok(e.code, `seed ${seed}: ${e.stack}`);
        seen.set(e.code, (seen.get(e.code) ?? 0) + 1);
      }
    };
    const approveAs = (who, p) => act(async () => {
      const v = await approvalView(w.deps(who), who, p.proposalId);
      return approve(w.deps(who), who, { proposalId: p.proposalId, bindingHash: v.bindingHash, decision: r.chance(0.9) ? 'approve' : 'decline' });
    });
    const ops = [];
    for (const p of proposals) for (const who of p.requiredApprovers) ops.push(() => approveAs(who, p));
    if (r.chance(0.6)) ops.push(() => act(() => applyUpdates(w.deps('app'), [{ cid: 'j:10101:est', value: r.pick([11, 12, 14]), fingerprint: `fp:${seed}`, sourceVersion: 2 }])));
    if (r.chance(0.3)) ops.push(() => act(() => accept(w.deps('sample-sales'), 'sample-sales', { proposalId: proposals[r.int(0, 1)].proposalId })));
    if (r.chance(0.15)) ops.push(() => act(() => withdraw(w.deps('sample-sales'), 'sample-sales', proposals[r.int(0, 1)].proposalId)));
    if (r.chance(0.1)) ops.push(() => act(async () => (w.advance(PROPOSAL_TTL_MS + 1), { code: 'EXPIRY' })));
    for (let i = ops.length - 1; i > 0; i--) {
      const j = r.int(0, i);
      [ops[i], ops[j]] = [ops[j], ops[i]];
    }
    await Promise.all(ops.map((op) => op()));
    w.store.hooks.beforeTransact = undefined;

    const head = await readHead(w.store);
    const versions = w.store.dump('journal').map((j) => j.value.version).sort((a, b) => a - b);
    assert.deepEqual(versions, Array.from({ length: head.version }, (_, i) => i + 1), `seed ${seed}: journal contiguous`);
    for (const c of head.commitments) assert.equal((await w.store.get('commitment', c.id)).rev, c.rev, `seed ${seed}: head matches detail ${c.id}`);
    const receipts = new Map(w.store.dump('receipt').map((x) => [x.key, x.value]));
    let acceptedCount = 0;
    for (const p of proposals) {
      const rec = await w.store.get('proposal', p.proposalId);
      assert.ok(TERMINAL_OK.has(rec.state), `seed ${seed}: state ${rec.state}`);
      if (rec.state !== 'ACCEPTED') continue;
      acceptedCount++;
      const receipt = receipts.get(rec.receiptId);
      assert.ok(receipt, `seed ${seed}: accepted proposal has its receipt`);
      assert.equal(checkMath(receipt.body), 'PROVEN', `seed ${seed}: accepted schedule satisfies its commitments`);
      const approvers = receipt.body.approvals.map((a) => a.accountId).sort();
      assert.deepEqual(approvers, [...rec.requiredApprovers].sort(), `seed ${seed}: every required approval, nobody else`);
    }
    assert.equal(receipts.size, acceptedCount, `seed ${seed}: no receipt without an accepted proposal`);
  }
  console.log('outcomes across 200 seeds:', Object.fromEntries(seen));
  assert.ok(seen.get('OK') > 200, 'the interleavings did real work');
});
