import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryStore } from '../src/store/memory.js';
import { ensureKeyring, rotateKey, signHash, verifySignature } from '../src/services/keyring.js';
import { isValid, statusLine, checkMath, sealReceipt, receiptStatus, contentHashOf } from '../src/services/receipts.js';
import { world, seedAtlas } from './support.js';
import { propose, approvalView, approve } from '../src/services/negotiation.js';

test('A2: valid only when all five dimensions pass (32 combinations); never "Valid" otherwise', () => {
  const dims = [['integrity', 'VALID', 'INVALID'], ['math', 'PROVEN', 'FAILED'], ['authorization', 'APPROVED', 'NEEDS_REAPPROVAL'], ['freshness', 'CURRENT', 'STALE'], ['lifecycle', 'ACTIVE', 'BROKEN']];
  let validCount = 0;
  for (let mask = 0; mask < 32; mask++) {
    const s = { needsReapprovalFrom: ['a'], staleBecause: [{}] };
    dims.forEach(([k, good, bad], i) => (s[k] = mask & (1 << i) ? bad : good));
    const v = isValid(s);
    if (v) validCount++;
    assert.equal(v, mask === 0);
    assert.equal(statusLine({ ...s, valid: v }) === 'Valid', mask === 0, `mask ${mask}`);
  }
  assert.equal(validCount, 1);
  assert.equal(statusLine({ integrity: 'VALID', math: 'PROVEN', authorization: 'NEEDS_REAPPROVAL', needsReapprovalFrom: ['x'], freshness: 'CURRENT', lifecycle: 'ACTIVE' }), 'Holds — awaiting re-approval from 1 person');
  assert.equal(isValid({ integrity: 'VALID', math: 'PROVEN', authorization: 'APPROVED', freshness: 'UNKNOWN', lifecycle: 'ACTIVE' }), false);
});

test('A6.6: concurrent key initialization yields one key; losers clean up their secrets', async () => {
  const store = createMemoryStore();
  const rings = await Promise.all(Array.from({ length: 10 }, (_, i) => ensureKeyring(store, { now: 1000 + i })));
  assert.equal(new Set(rings.map((r) => r.active)).size, 1);
  assert.equal(store.secretKeys().length, 1);
});

test('A6.6: rotation during signing — old signatures still verify, new ones use the new kid', async () => {
  const store = createMemoryStore();
  const [s1, ring2] = await Promise.all([signHash(store, 'abc', { now: 1 }), rotateKey(store, { now: 2 })]);
  assert.ok((await verifySignature(store, { ...s1, contentHash: 'abc' })).ok);
  const s2 = await signHash(store, 'def', { now: 3 });
  assert.equal(s2.kid, ring2.active);
  assert.ok((await verifySignature(store, { ...s2, contentHash: 'def' })).ok);
  assert.equal((await verifySignature(store, { ...s2, contentHash: 'xyz' })).ok, false);
  const ring = await store.get('settings', 'keyring');
  await store.transact([{ op: 'set', entity: 'settings', key: 'keyring', value: { ...ring, keys: { ...ring.keys, [s1.kid]: { ...ring.keys[s1.kid], revokedAt: 4 } } } }]);
  assert.equal((await verifySignature(store, { ...s1, contentHash: 'abc' })).reason, 'REVOKED_KEY');
});

test('HMAC fallback signs and verifies (installation-only verification)', async () => {
  const store = createMemoryStore();
  await ensureKeyring(store, { now: 1, alg: 'HS256' });
  const s = await signHash(store, 'h', { now: 2 });
  assert.equal(s.alg, 'HS256');
  assert.ok((await verifySignature(store, { ...s, contentHash: 'h' })).ok);
});

test('tampering: body edit → integrity INVALID; resigned wrong witness → math FAILED', async () => {
  const w = world();
  await seedAtlas(w);
  const p = await propose(w.deps('sample-sales'), 'sample-sales', { changes: [{ op: 'edit', cid: 'j:10188:due', value: '2027-02-06' }] });
  const v = await approvalView(w.deps('sample-sales'), 'sample-sales', p.proposalId);
  const r = await approve(w.deps('sample-sales'), 'sample-sales', { proposalId: p.proposalId, bindingHash: v.bindingHash, decision: 'approve' });
  const rec = await w.store.get('receipt', r.receiptId);
  const current = new Map();
  for (const c of rec.body.commitments) current.set(c.id, await w.store.get('commitment', c.id));
  assert.equal((await receiptStatus(w.store, rec, current)).valid, true);
  const tampered = structuredClone(rec);
  tampered.body.commitments[0].value = 99;
  assert.equal((await receiptStatus(w.store, tampered, current)).integrity, 'INVALID');
  const badBody = structuredClone(rec.body);
  badBody.verdict.witness['e:10188:f'] = '2027-01-01';
  assert.equal(checkMath(badBody), 'FAILED');
  const resealed = await sealReceipt(w.store, badBody, { now: 5 });
  const st = await receiptStatus(w.store, resealed, current);
  assert.equal(st.integrity, 'VALID');
  assert.equal(st.math, 'FAILED');
  assert.equal(st.valid, false);
  assert.equal(contentHashOf(rec.body), rec.contentHash);
});
