// @ts-check
/**
 * Canonical JSON (receipts, binding hashes, graph hashes).
 * Keys sorted by UTF-16 code unit order, undefined members dropped, integers
 * only (no floats, NaN, Infinity), no whitespace. The open verifier
 * (tools/verify-receipt.mjs) implements exactly the same rules.
 */
import { createHash } from 'node:crypto';

/** @param {unknown} v @returns {string} */
export function canonicalize(v) {
  if (v === null) return 'null';
  switch (typeof v) {
    case 'boolean':
      return v ? 'true' : 'false';
    case 'number':
      if (!Number.isSafeInteger(v)) throw new TypeError('canonical JSON allows safe integers only');
      return Object.is(v, -0) ? '0' : String(v);
    case 'string':
      return JSON.stringify(v);
    case 'object': {
      if (Array.isArray(v)) return `[${v.map((x) => canonicalize(x === undefined ? null : x)).join(',')}]`;
      const o = /** @type {Record<string, unknown>} */ (v);
      const keys = Object.keys(o).filter((k) => o[k] !== undefined).sort();
      return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalize(o[k])}`).join(',')}}`;
    }
    default:
      throw new TypeError(`canonical JSON cannot encode ${typeof v}`);
  }
}

/** @param {string} s */
export const sha256Hex = (s) => createHash('sha256').update(s, 'utf8').digest('hex');

/** @param {unknown} v */
export const hashOf = (v) => sha256Hex(canonicalize(v));

/** Short human-checkable binding code, e.g. "7F3K-92QD". @param {string} hex */
export function shortCode(hex) {
  const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  let n = BigInt(`0x${hex.slice(0, 10)}`);
  let out = '';
  for (let i = 0; i < 8; i++) {
    out = alphabet[Number(n % 32n)] + out;
    n /= 32n;
  }
  return `${out.slice(0, 4)}-${out.slice(4)}`;
}
