import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { world } from './support.js';
import { negotiationChecks } from '../src/handlers/harness-recovery.js';
import { getReceipt } from '../src/services/receiptview.js';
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
