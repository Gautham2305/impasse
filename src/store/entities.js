// @ts-check
/**
 * Custom Entity Store schema. Conditions may only name typed attributes listed
 * here (CE conditions work on typed attributes; `data`-style payloads are `any`).
 * The manifest's app.storage.entities is generated from this table so the two
 * cannot drift (see tools/check-manifest.mjs).
 */
export const ENTITIES = Object.freeze({
  ledger: { attrs: { version: 'integer' }, indexes: [] },
  journal: { attrs: { version: 'integer', type: 'string' }, indexes: [] },
  commitment: { attrs: { rev: 'integer', status: 'string' }, indexes: [] },
  scope: { attrs: { rev: 'integer', ownerId: 'string' }, indexes: [] },
  proposal: { attrs: { stateVersion: 'integer', state: 'string', proposerId: 'string' }, indexes: [['byProposer', 'proposerId'], ['byState', 'state']] },
  approval_req: { attrs: { approverId: 'string', state: 'string' }, indexes: [['byApprover', 'approverId']] },
  receipt: { attrs: { lifecycle: 'string', scopeId: 'string', seq: 'integer' }, indexes: [['byScope', 'scopeId'], ['byLifecycle', 'lifecycle']] },
  job: { attrs: { jobVersion: 'integer', state: 'string', fence: 'integer', nextAt: 'integer' }, indexes: [['byState', 'state']] },
  outbox: { attrs: { state: 'string', ver: 'integer' }, indexes: [['byState', 'state']] },
  budget: { attrs: { version: 'integer' }, indexes: [] },
  budget_res: { attrs: { state: 'string', createdAt: 'integer' }, indexes: [['byState', 'state']] },
  ratelimit: { attrs: { version: 'integer' }, indexes: [] },
  audit: { attrs: { at: 'integer', kind: 'string' }, indexes: [['byKind', 'kind']] },
  settings: { attrs: { version: 'integer' }, indexes: [] },
});

/** Forge limits [D] and Impasse's stricter app limits (A6.4). */
export const LIMITS = Object.freeze({
  forgeObjectBytes: 240 * 1024,
  forgeTxnBytes: 4 * 1024 * 1024,
  forgeTxnOps: 25,
  forgeKeyChars: 500,
  headBytes: 200 * 1024,
  recordBytes: 230 * 1024,
  txnBytes: 3.5 * 1024 * 1024,
});

/** Serialized size of a record exactly as it will be stored. @param {unknown} v */
export const sizeOf = (v) => Buffer.byteLength(JSON.stringify(v), 'utf8');
