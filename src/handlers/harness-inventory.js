// @ts-check
/**
 * DEVELOPMENT-ONLY: what one installation's storage holds, for migration
 * evidence. Ids, counts, hashes and verification results only — no account
 * ids, names, labels or source text.
 */
import { createHash } from 'node:crypto';
import { readHead } from '../store/ledger.js';
import { KEYRING_KEY, verifySignature } from '../services/keyring.js';
import { checkMath, contentHashOf } from '../services/receipts.js';
import { canonicalize } from '../domain/canonical.js';

const sha = (/** @type {string} */ s) => createHash('sha256').update(s).digest('hex').slice(0, 16);

const INDEXED = [
  ['proposal', 'state', ['DRAFT', 'PENDING_APPROVAL', 'READY', 'CONFLICTED', 'ACCEPTED', 'DECLINED', 'WITHDRAWN', 'EXPIRED']],
  ['receipt', 'lifecycle', ['ACTIVE', 'SUPERSEDED', 'BROKEN']],
  ['job', 'state', ['QUEUED', 'RUNNING', 'DONE', 'FAILED']],
  ['outbox', 'state', ['PENDING', 'SENT', 'FAILED']],
];

/** @param {any} store */
export async function inventory(store) {
  const head = await readHead(store);
  const ring = await store.get('settings', KEYRING_KEY);
  const keys = [];
  for (const [kid, m] of Object.entries(ring?.keys ?? {})) {
    const meta = /** @type {any} */ (m);
    keys.push({ kid, alg: meta.alg, active: kid === ring.active, publicKeyHash: meta.publicKey ? sha(meta.publicKey) : null, secretPresent: !!(await store.getSecret(`signing:${kid}`)) });
  }
  const index = await store.get('settings', 'scope-index');
  const scopes = [];
  for (const id of index?.ids ?? []) {
    const s = await store.get('scope', id);
    scopes.push({ id, present: !!s, projects: s?.definition?.projects ?? [], pages: s?.definition?.pages?.length ?? 0 });
  }
  /** @type {Record<string, Record<string, number>>} */
  const counts = {};
  const proposals = [];
  const receipts = [];
  for (const [entity, attr, values] of /** @type {[string,string,string[]][]} */ (INDEXED)) {
    counts[entity] = {};
    for (const v of values) {
      // The index also returns test-namespace records (`<ns>:<key>`): keep the installation's own.
      const rows = (await store.query(entity, { attr, equals: v })).filter((/** @type {any} */ r) => !/^[a-z0-9]+:(prop|rcpt|reval|sync|notify):/.test(r.key));
      if (!rows.length) continue;
      counts[entity][v] = rows.length;
      if (entity === 'proposal') proposals.push(...rows.map((/** @type {any} */ r) => ({ id: r.value.id, state: v, receiptId: r.value.receiptId ?? null })));
      if (entity === 'receipt') {
        for (const { value: rec } of rows) {
          const hashOk = contentHashOf(rec.body) === rec.contentHash;
          receipts.push({ id: rec.id, lifecycle: v, kid: rec.kid, contentHash: rec.contentHash.slice(0, 16), hashOk, signatureOk: (await verifySignature(store, rec)).ok, math: checkMath(rec.body) });
        }
      }
    }
  }
  return {
    ledger: { version: head.version, events: head.events.length, commitments: head.commitments.length, graphHash: head.graphHash, headHash: sha(canonicalize({ e: head.events, c: head.commitments })) },
    keys, scopes, counts, proposals, receipts,
  };
}
