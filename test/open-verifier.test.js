import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { world } from './support.js';
import { negotiationChecks } from '../src/handlers/harness-recovery.js';
import { getReceipt, verifyReceiptJson } from '../src/services/receiptview.js';
import { canonicalize } from '../src/domain/canonical.js';
import { checkMath as internalMath } from '../src/services/receipts.js';
import { verifyReceipt, canonical, checkMath } from '../tools/verify-receipt.mjs';
import { createHash } from 'node:crypto';

async function realReceipt() {
  const w = world();
  await negotiationChecks((p) => w.deps(p));
  const recs = w.store.dump('receipt');
  assert.equal(recs.length, 1);
  return (await getReceipt(w.deps('sample-legal'), 'sample-legal', recs[0].key)).export;
}
const rehash = (r) => ({ ...r, contentHash: createHash('sha256').update(canonical(r.body)).digest('hex') });

test('open verifier: a real receipt is VALID and PROVEN, and agrees with Impasse', async () => {
  const r = await realReceipt();
  const v = verifyReceipt(r, r.publicKey);
  assert.equal(v.integrity, 'VALID', JSON.stringify(v.problems));
  assert.equal(v.math, 'PROVEN', JSON.stringify(v.problems));
  assert.equal(v.keyPinned, true);
  assert.equal(internalMath(r.body), 'PROVEN');
  assert.equal(canonical(r.body), canonicalize(r.body), 'independent canonical form matches');
});

test('open verifier: tampering is detected (value, re-hashed body, wrong key, broken schedule)', async () => {
  const r = await realReceipt();
  const c = structuredClone(r);
  c.body.commitments[0].value = typeof c.body.commitments[0].value === 'number' ? c.body.commitments[0].value + 1 : '2099-01-01';
  assert.equal(verifyReceipt(c, r.publicKey).integrity, 'INVALID', 'hash mismatch');
  assert.equal(verifyReceipt(rehash(c), r.publicKey).integrity, 'INVALID', 'signature no longer covers the content');
  const other = (await realReceipt()).publicKey;
  assert.notEqual(other, r.publicKey);
  assert.equal(verifyReceipt(r, other).integrity, 'INVALID', 'pinned key differs');
  // Witness that violates a duration: same math verdict from both implementations.
  const bad = structuredClone(r.body);
  const dur = bad.commitments.find((x) => x.kind === 'DURATION' && ['CONFIRMED', 'UNCONFIRMED'].includes(x.status));
  bad.verdict.witness[`e:${dur.subject.task}:f`] = bad.verdict.witness[`e:${dur.subject.task}:s`];
  if (dur.value > 0) {
    assert.equal(checkMath(bad).math, 'FAILED');
    assert.equal(internalMath(bad), 'FAILED');
  }
  bad.verdict.witness[Object.keys(bad.verdict.witness)[0]] = '2027-02-29';
  assert.equal(checkMath(bad).math, 'FAILED', 'invalid calendar date');
});

test('open verifier CLI: exit 0 for a valid pinned receipt, 1 when tampered', async () => {
  const r = await realReceipt();
  const dir = mkdtempSync(join(tmpdir(), 'impasse-rcpt-'));
  writeFileSync(join(dir, 'r.json'), JSON.stringify(r));
  const outp = execFileSync(process.execPath, ['tools/verify-receipt.mjs', join(dir, 'r.json'), '--pubkey', r.publicKey], { encoding: 'utf8' });
  assert.equal(JSON.parse(outp).integrity, 'VALID');
  const t = structuredClone(r);
  t.signature = Buffer.alloc(64).toString('base64');
  writeFileSync(join(dir, 't.json'), JSON.stringify(t));
  assert.throws(() => execFileSync(process.execPath, ['tools/verify-receipt.mjs', join(dir, 't.json'), '--pubkey', r.publicKey], { stdio: 'pipe' }), (e) => e.status === 1);
});

test('open verifier: a forged receipt carrying its own key is never VALID; only a pinned trusted key makes a receipt VALID (2026-12-21)', async () => {
  const { generateKeyPairSync, sign } = await import('node:crypto');
  const real = await realReceipt();
  // Forger: edits the body, re-hashes, signs with a fresh key and embeds that key.
  const forged = structuredClone(real);
  forged.body.id = `${forged.body.id}-forged`;
  const f = rehash(forged);
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  f.publicKey = publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
  f.signature = sign(null, Buffer.from(f.contentHash, 'utf8'), privateKey).toString('base64');
  const unpinned = verifyReceipt(f);
  assert.equal(unpinned.integrity, 'UNPINNED', 'a self-carried key proves nothing');
  assert.match(unpinned.problems.join(' '), /pass --pubkey/);
  assert.equal(verifyReceipt(f, real.publicKey).integrity, 'INVALID', 'against the installation key the forgery fails');
  // The genuine receipt without a pinned key is not VALID either, and is VALID once pinned.
  assert.equal(verifyReceipt(real).integrity, 'UNPINNED');
  assert.equal(verifyReceipt(real, real.publicKey).integrity, 'VALID');
  // CLI: exit 3 unpinned, 0 pinned.
  const dir = mkdtempSync(join(tmpdir(), 'impasse-rcpt-'));
  writeFileSync(join(dir, 'f.json'), JSON.stringify(f));
  assert.throws(() => execFileSync(process.execPath, ['tools/verify-receipt.mjs', join(dir, 'f.json')], { stdio: 'pipe' }), (e) => e.status === 3);
  assert.throws(() => execFileSync(process.execPath, ['tools/verify-receipt.mjs', join(dir, 'f.json'), '--pubkey', real.publicKey], { stdio: 'pipe' }), (e) => e.status === 1);
});

test('in-app verification trusts only the installation keyring, never a key carried by the receipt (2026-12-21)', async () => {
  const { generateKeyPairSync, sign } = await import('node:crypto');
  const { verifySignature } = await import('../src/services/keyring.js');
  const w = world();
  await negotiationChecks((p) => w.deps(p));
  const real = (await getReceipt(w.deps('sample-legal'), 'sample-legal', w.store.dump('receipt')[0].key)).export;
  assert.equal((await verifySignature(w.store, real)).ok, true);
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const forged = { ...real, publicKey: publicKey.export({ format: 'der', type: 'spki' }).toString('base64'), signature: sign(null, Buffer.from(real.contentHash, 'utf8'), privateKey).toString('base64') };
  assert.deepEqual(await verifySignature(w.store, forged), { ok: false, reason: 'BAD_SIGNATURE' }, 'the embedded key is ignored');
  assert.equal((await verifySignature(w.store, { ...forged, kid: 'k-unknown' })).reason, 'UNKNOWN_KEY');
});

test('a receipt copied from the text form of an MCP response (empty fields dropped) still verifies; altered copies do not', async () => {
  const w = world();
  await negotiationChecks((p) => w.deps(p));
  const r = (await getReceipt(w.deps('sample-legal'), 'sample-legal', w.store.dump('receipt')[0].key)).export;
  const strip = (v) => JSON.parse(JSON.stringify(v, (_, x) => (x === null ? undefined : x)));
  const copy = strip(r);
  assert.notEqual(canonical(copy.body), canonical(r.body), 'the copy really lacks fields');
  assert.equal(verifyReceipt(copy, r.publicKey).integrity, 'VALID');
  assert.equal((await verifyReceiptJson(w.deps('sample-legal'), JSON.stringify(copy))).integrity, 'VALID');
  const altered = [
    (b) => { b.commitments[0].rev += 1; },
    (b) => { delete b.commitments[0].rev; },
    (b) => { delete b.approvals; },
    (b) => { b.acceptedBy.declaredAgent = 'someone else'; },
    (b) => { b.prevReceiptHash = 'ab'; },
    (b) => { delete b.commitments.find((c) => c.ownerId).ownerId; },
  ];
  for (const f of altered) {
    const bad = structuredClone(copy);
    f(bad.body);
    assert.equal(verifyReceipt(bad, r.publicKey).integrity, 'INVALID', String(f));
    assert.equal((await verifyReceiptJson(w.deps('sample-legal'), JSON.stringify(bad))).integrity, 'INVALID', String(f));
  }
});
