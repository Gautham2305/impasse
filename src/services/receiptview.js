// @ts-check
/**
 * Receipt read paths (A2, A4). A stored receipt exists for a caller only if
 * the caller can view ALL of its sources; ids are never capabilities.
 * Verifying caller-supplied JSON checks integrity and math only and returns
 * nothing stored.
 */
import { getMany } from '../store/many.js';
import { anchorsOf } from '../authz/oracle.js';
import { ImpasseError } from '../store/errors.js';
import { receiptStatus, statusLine, contentHashOf, checkMath, restoreNulls, RECEIPT_SCHEMA } from './receipts.js';
import { verifySignature, KEYRING_KEY } from './keyring.js';
import { AUTHORITATIVE } from './view.js';
import { writeBackStatus } from './outbox.js';
import { loadScope } from './status.js';

const NOT_FOUND = () => new ImpasseError('NOT_FOUND', 'Receipt not found.');
export const MAX_RECEIPT_JSON = 64 * 1024;

/** @param {{store:any, oracle:any}} deps @param {string} principal @param {string} receiptId */
export async function getReceipt(deps, principal, receiptId) {
  if (typeof receiptId !== 'string' || !/^rcpt:[0-9A-Z]{26}$/.test(receiptId)) throw NOT_FOUND();
  const rec = await deps.store.get('receipt', receiptId);
  if (!rec) throw NOT_FOUND();
  const current = new Map();
  const anchors = new Set();
  const cids = rec.lifecycle === 'ERASED' ? rec.cids : rec.body.commitments.map((/** @type {any} */ c) => c.id);
  const details = await getMany(deps.store, 'commitment', cids);
  for (const [i, cid] of cids.entries()) {
    const d = details[i];
    if (!d) throw NOT_FOUND(); // provenance unknown → cannot prove visibility
    for (const a of anchorsOf(d.src)) anchors.add(a);
    current.set(cid, d);
  }
  if (anchors.size === 0) throw NOT_FOUND();
  const seen = await deps.oracle.visible(principal, [...anchors]);
  if (![...anchors].every((a) => seen.has(a))) throw NOT_FOUND();
  // Said only to someone who could have opened the receipt.
  if (rec.lifecycle === 'ERASED') throw new ImpasseError('ERASED', 'This receipt was erased for privacy: it named someone whose Atlassian account is closed. The dates agreed in it still apply.', { issuedAt: rec.issuedAt });
  const wb = await writeBackStatus(deps.store, rec.id, rec.body.commitments.map((/** @type {any} */ c) => c.id));
  const status = { ...(await receiptStatus(deps.store, rec, current)), writeBack: wb.writeBack };
  const ring = await deps.store.get('settings', KEYRING_KEY);
  const meta = ring?.keys?.[rec.kid];
  return {
    receiptId: rec.id,
    status,
    statusLine: statusLine(status),
    valid: status.valid,
    issuedAt: new Date(rec.body.issuedAt).toISOString(),
    witness: rec.body.verdict.witness,
    commitments: rec.body.commitments.map((/** @type {any} */ c) => ({ id: c.id, kind: c.kind, value: c.value })),
    approvals: rec.body.approvals.map((/** @type {any} */ a) => ({ accountId: a.accountId, revision: a.revision })),
    writeBackFields: wb.fields,
    // Source labels like "PLAT-12 · due date". The caller can view every source (checked above).
    labels: Object.fromEntries([...current].filter(([, c]) => typeof c?.source?.label === 'string').map(([cid, c]) => [cid, c.source.label])),
    // For tools/verify-receipt.mjs. Same visibility gate as the rest of this response.
    export: { body: rec.body, contentHash: rec.contentHash, kid: rec.kid, alg: rec.alg, signature: rec.signature, publicKey: meta?.alg === 'Ed25519' ? meta.publicKey : null },
    ...AUTHORITATIVE,
  };
}

const LISTED = 5;

/**
 * The latest agreements of one analysis, newest first, so a receipt can be reopened after
 * the approval screen is gone. Each goes through getReceipt's own visibility check; one the
 * caller may not view is left out without a trace.
 * @param {{store:any, oracle:any}} deps @param {string} principal @param {string} scopeId
 */
export async function scopeReceipts(deps, principal, scopeId) {
  const scope = await loadScope(deps, principal, scopeId);
  const rows = await deps.store.query('receipt', { attr: 'scopeId', equals: scope.id, limit: 100 });
  const ids = rows.map((/** @type {any} */ r) => r.value.id).sort().reverse().slice(0, LISTED);
  const seen = await Promise.all(ids.map((/** @type {string} */ id) => getReceipt(deps, principal, id).catch((e) => {
    if (e instanceof ImpasseError && e.code === 'NOT_FOUND') return null;
    if (e instanceof ImpasseError && e.code === 'ERASED') return { receiptId: id, issuedAt: new Date(/** @type {any} */ (e).details?.issuedAt ?? 0).toISOString(), valid: false, statusLine: 'Erased for privacy' };
    throw e;
  })));
  return { receipts: seen.flatMap((r) => (r ? [{ receiptId: r.receiptId, issuedAt: r.issuedAt, valid: r.valid, statusLine: r.statusLine }] : [])) };
}

/** @param {{store:any}} deps @param {string} json */
export async function verifyReceiptJson(deps, json) {
  if (typeof json !== 'string' || Buffer.byteLength(json, 'utf8') > MAX_RECEIPT_JSON) throw new ImpasseError('INVALID_INPUT', 'Paste a receipt of up to 64 KB.');
  /** @type {any} */
  let r;
  try {
    r = JSON.parse(json);
  } catch {
    throw new ImpasseError('INVALID_INPUT', 'That is not valid JSON.');
  }
  if (!r || typeof r !== 'object' || r.body?.schema !== RECEIPT_SCHEMA) throw new ImpasseError('INVALID_INPUT', 'That is not an Impasse receipt.');
  if (contentHashOf(r.body) !== r.contentHash) r.body = restoreNulls(r.body);
  const hashOk = contentHashOf(r.body) === r.contentHash;
  const sig = hashOk ? await verifySignature(deps.store, r) : { ok: false };
  const integrity = hashOk && sig.ok ? 'VALID' : 'INVALID';
  const math = checkMath(r.body);
  return {
    integrity,
    math,
    note: 'Checks only that this installation signed exactly this content and that its schedule satisfies its listed commitments. It says nothing about current sources or approvals.',
  };
}
