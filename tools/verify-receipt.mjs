#!/usr/bin/env node
/**
 * Impasse open receipt verifier. No dependencies; Node 18+.
 *
 *   node tools/verify-receipt.mjs receipt.json [--pubkey <base64 SPKI DER>]
 *
 * receipt.json is the export from Impasse: {body, contentHash, kid, alg, signature, publicKey?}.
 *
 * Checks, independently of Impasse's own code:
 *   integrity  the content hash matches the canonical body, and the Ed25519 signature verifies;
 *   math       the recorded schedule satisfies every listed commitment.
 * It cannot check whether sources have changed since, or current approvals: only
 * Impasse can, for a caller who can view the sources. A signature shows that the
 * installation holding the key issued exactly this content; it does not prove what
 * the sources said. Pin the key: pass --pubkey from the Impasse admin page, otherwise
 * the key embedded in the export is used and the result says it is unpinned.
 *
 * Exit code 0 only when integrity is VALID and math is PROVEN.
 */
import { createHash, createPublicKey, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';

/** Canonical JSON: sorted keys, undefined dropped, safe integers only, no whitespace. */
export function canonical(v) {
  if (v === null) return 'null';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'number') {
    if (!Number.isSafeInteger(v)) throw new TypeError('non-integer number');
    return Object.is(v, -0) ? '0' : String(v);
  }
  if (typeof v === 'string') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map((x) => canonical(x === undefined ? null : x)).join(',')}]`;
  if (typeof v === 'object') {
    const keys = Object.keys(v).filter((k) => v[k] !== undefined).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`;
  }
  throw new TypeError(`cannot encode ${typeof v}`);
}

const DAY = 86_400_000;
const MIN_DAY = Date.UTC(2000, 0, 1) / DAY;
const MAX_DAY = Date.UTC(2100, 11, 31) / DAY;

/** Strict YYYY-MM-DD → day index, or null. */
export function day(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const [y, m, d] = s.split('-').map(Number);
  const t = Date.UTC(y, m - 1, d);
  const back = new Date(t);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== m - 1 || back.getUTCDate() !== d) return null;
  const n = t / DAY;
  return n >= MIN_DAY && n <= MAX_DAY ? n : null;
}

const int = (v, lo, hi) => Number.isSafeInteger(v) && v >= lo && v <= hi;

/** Check every listed active commitment against the witness. Returns {math, problems}. */
export function checkMath(body) {
  /** @type {string[]} */
  const problems = [];
  if (body?.verdict?.feasibility !== 'HOLDS') return { math: 'FAILED', problems: ['verdict is not HOLDS'] };
  const t = new Map();
  for (const [ev, d] of Object.entries(body.verdict.witness ?? {})) {
    const n = day(d);
    if (n === null) problems.push(`${ev}: witness date invalid or outside 2000-2100`);
    else t.set(ev, n);
  }
  const at = (ev) => {
    if (!t.has(ev)) problems.push(`${ev}: no scheduled date`);
    return t.get(ev);
  };
  const tasks = new Set((body.events ?? []).filter((e) => e.task).map((e) => String(e.task)));
  for (const task of tasks) {
    const s = t.get(`e:${task}:s`);
    const f = t.get(`e:${task}:f`);
    if (s !== undefined && f !== undefined && f < s) problems.push(`task ${task}: finishes before it starts`);
  }
  for (const c of body.commitments ?? []) {
    if (!['CONFIRMED', 'UNCONFIRMED'].includes(c.status)) continue;
    const s = c.subject ?? {};
    switch (c.kind) {
      case 'RELEASE': {
        const d = day(c.value); const e = at(s.event);
        if (d === null) problems.push(`${c.id}: bad date`); else if (e !== undefined && e < d) problems.push(`${c.id}: starts before ${c.value}`);
        break;
      }
      case 'DEADLINE': {
        const d = day(c.value); const e = at(s.event);
        if (d === null) problems.push(`${c.id}: bad date`); else if (e !== undefined && e > d) problems.push(`${c.id}: after ${c.value}`);
        break;
      }
      case 'DURATION': {
        const a = at(`e:${s.task}:s`); const b = at(`e:${s.task}:f`);
        if (!int(c.value, 0, 3650)) problems.push(`${c.id}: bad duration`); else if (a !== undefined && b !== undefined && b - a < c.value) problems.push(`${c.id}: shorter than ${c.value} days`);
        break;
      }
      case 'PRECEDENCE': {
        const a = at(s.from); const b = at(s.to);
        if (!int(c.value, -365, 3650)) problems.push(`${c.id}: bad lag`); else if (a !== undefined && b !== undefined && b - a < c.value) problems.push(`${c.id}: gap below ${c.value} days`);
        break;
      }
      case 'MAX_GAP': {
        const a = at(s.from); const b = at(s.to);
        if (!int(c.value, 0, 3650)) problems.push(`${c.id}: bad gap`); else if (a !== undefined && b !== undefined && b - a > c.value) problems.push(`${c.id}: gap above ${c.value} days`);
        break;
      }
      default:
        problems.push(`${c.id}: unknown kind ${c.kind}`);
    }
  }
  return { math: problems.length ? 'FAILED' : 'PROVEN', problems };
}

/** @param {any} r receipt export @param {string|null} pinned base64 SPKI DER */
export function verifyReceipt(r, pinned = null) {
  const out = { receiptId: r?.body?.id ?? null, kid: r?.kid ?? null, integrity: 'INVALID', keyPinned: Boolean(pinned), keyFingerprint: /** @type {string|null} */ (null), math: 'FAILED', problems: /** @type {string[]} */ ([]) };
  if (!r?.body || r.body.schema !== 'impasse.receipt/1') return { ...out, problems: ['not an Impasse receipt'] };
  let hashOk = false;
  try {
    hashOk = createHash('sha256').update(canonical(r.body), 'utf8').digest('hex') === r.contentHash;
  } catch (e) {
    out.problems.push(`body is not canonical JSON: ${/** @type {Error} */ (e).message}`);
  }
  if (!hashOk) out.problems.push('content hash does not match the body');
  const keyB64 = pinned ?? r.publicKey ?? null;
  if (r.alg !== 'Ed25519') out.problems.push(`${r.alg} receipts can be verified only by the issuing installation`);
  else if (!keyB64) out.problems.push('no public key: pass --pubkey');
  else if (hashOk) {
    try {
      const der = Buffer.from(keyB64, 'base64');
      out.keyFingerprint = createHash('sha256').update(der).digest('hex').slice(0, 16);
      const ok = verify(null, Buffer.from(r.contentHash, 'utf8'), createPublicKey({ key: der, format: 'der', type: 'spki' }), Buffer.from(String(r.signature), 'base64'));
      if (ok) out.integrity = 'VALID'; else out.problems.push('signature does not verify with this key');
    } catch (e) {
      out.problems.push(`key or signature unreadable: ${/** @type {Error} */ (e).message}`);
    }
  }
  const m = checkMath(r.body);
  out.math = m.math;
  out.problems.push(...m.problems);
  return out;
}

if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, '/').replace(/^([A-Za-z]:)/, '/$1')}` || process.argv[1]?.endsWith('verify-receipt.mjs')) {
  const args = process.argv.slice(2);
  const file = args.find((a) => !a.startsWith('--'));
  const i = args.indexOf('--pubkey');
  if (!file) {
    console.error('usage: node tools/verify-receipt.mjs receipt.json [--pubkey <base64>]');
    process.exit(2);
  }
  const res = verifyReceipt(JSON.parse(readFileSync(file, 'utf8')), i >= 0 ? args[i + 1] : null);
  console.log(JSON.stringify(res, null, 2));
  if (!res.keyPinned && res.integrity === 'VALID') console.error('Note: key not pinned. Compare keyFingerprint with the key listed on the Impasse admin page, or pass --pubkey.');
  process.exit(res.integrity === 'VALID' && res.math === 'PROVEN' ? 0 : 1);
}
