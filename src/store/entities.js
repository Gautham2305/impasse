// @ts-check
/**
 * Custom Entity Store schema. Conditions may only name typed attributes listed
 * here (CE conditions work on typed attributes; `data`-style payloads are `any`).
 * The manifest's app.storage.entities is generated from this table so the two
 * cannot drift (test/manifest.test.js). Indexes are simple: index name = attribute.
 */
export const ENTITIES = Object.freeze({
  ledger: { attrs: { version: 'integer' }, indexes: [] },
  journal: { attrs: { version: 'integer', type: 'string' }, indexes: [] },
  commitment: { attrs: { rev: 'integer', status: 'string' }, indexes: [] },
  scope: { attrs: { rev: 'integer', ownerId: 'string' }, indexes: [] },
  proposal: { attrs: { stateVersion: 'integer', state: 'string', proposerId: 'string' }, indexes: ['proposerId', 'state'] },
  approval_req: { attrs: { approverId: 'string', state: 'string' }, indexes: ['approverId'] },
  receipt: { attrs: { lifecycle: 'string', scopeId: 'string', seq: 'integer' }, indexes: ['scopeId', 'lifecycle'] },
  job: { attrs: { jobVersion: 'integer', state: 'string', fence: 'integer', nextAt: 'float' }, indexes: ['state'] },
  outbox: { attrs: { state: 'string', ver: 'integer' }, indexes: ['state'] },
  budget: { attrs: { version: 'integer' }, indexes: [] },
  budget_res: { attrs: { state: 'string', createdAt: 'float' }, indexes: ['state'] },
  ratelimit: { attrs: { version: 'integer' }, indexes: [] },
  audit: { attrs: { at: 'float', kind: 'string' }, indexes: ['kind'] },
  settings: { attrs: { version: 'integer' }, indexes: [] },
});

/** Forge limits [D] and Impasse's stricter app limits (A6.4). */
export const LIMITS = Object.freeze({
  forgeObjectBytes: 240 * 1024,
  forgeTxnBytes: 4 * 1024 * 1024,
  forgeTxnOps: 25,
  forgeKeyChars: 500,
  headBytes: 200 * 1024,
  // Uncompressed model bound. Creating a 200-issue scope is synchronous (UI resolver, 25 s limit);
  // measured on Forge (2026-12-21, CPU only): 7.1 s at 1,600 issues, 12.6 s at 2,400. This bound
  // stops near 1,650 issues so the slowest scope stays far from the limit once storage I/O is added.
  headRawBytes: 900 * 1024,
  recordBytes: 230 * 1024,
  txnBytes: 3.5 * 1024 * 1024,
});

/** Serialized size of a record exactly as it will be stored. @param {unknown} v */
export const sizeOf = (v) => Buffer.byteLength(JSON.stringify(v), 'utf8');
