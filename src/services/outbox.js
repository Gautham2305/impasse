// @ts-check
/** Write-back outbox records: keys and the receipt's write-back badge (kept separate from validity, A2). */
import { FIELD_CID } from '../domain/sourcemap.js';

export const outboxKey = (/** @type {string} */ receiptId, /** @type {string} */ cid) => `wb:${receiptId}:${cid}`;

/** Status of every field of a receipt's write-back, and the overall badge. @param {any} store @param {string} receiptId @param {string[]} cids */
export async function writeBackStatus(store, receiptId, cids) {
  const fields = [];
  for (const cid of cids.filter((c) => FIELD_CID.test(c)).slice(0, 30)) {
    const r = await store.get('outbox', outboxKey(receiptId, cid));
    if (r) fields.push({ cid, state: r.state, from: r.from, to: r.to, at: r.at ?? null });
  }
  return { writeBack: overall(fields.map((f) => f.state)), fields };
}

/** @param {string[]} states */
export function overall(states) {
  if (states.length === 0) return 'NOT_REQUESTED';
  if (states.every((s) => s === 'APPLIED')) return 'APPLIED';
  if (states.includes('AMBIGUOUS') || states.includes('APPLYING')) return 'AMBIGUOUS';
  if (states.some((s) => s === 'APPLIED')) return 'PARTIAL';
  return 'FAILED';
}
