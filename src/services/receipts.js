// @ts-check
/**
 * Receipts (blueprint §8 as amended by A2).
 *
 * Status dimensions are kept separate and never collapsed:
 *   integrity      VALID | INVALID           hash + signature
 *   math           PROVEN | FAILED           witness satisfies every listed constraint
 *   authorization  APPROVED | NEEDS_REAPPROVAL
 *   freshness      CURRENT | STALE | UNKNOWN (per caller, from current source fingerprints)
 *   lifecycle      ACTIVE | SUPERSEDED | BROKEN
 *   writeBack      NOT_REQUESTED | APPLIED | PARTIAL | FAILED | AMBIGUOUS  (badge only)
 * valid = integrity VALID ∧ math PROVEN ∧ authorization APPROVED ∧ freshness CURRENT ∧ lifecycle ACTIVE
 */
import { canonicalize, sha256Hex } from '../domain/canonical.js';
import { compile } from '../domain/compile.js';
import { verifyWitness } from '../domain/verifier.js';
import { parseDate, formatDate } from '../domain/dates.js';
import { fieldFingerprint } from '../domain/sourcemap.js';
import { signHash, verifySignature } from './keyring.js';

export const RECEIPT_SCHEMA = 'impasse.receipt/1';

/**
 * @param {{
 *   id:string, scopeId:string|null, components:string[], ledgerVersion:number, graphHash:string, prevReceiptHash:string|null,
 *   events:any[], commitments:any[], witness:Map<string, number>, assumptions:string[],
 *   approvals:{accountId:string, revision:number, bindingHash:string, at:number}[],
 *   acceptedBy:{accountId:string, channel:string, declaredAgent?:string|null}, sourcesCheckedAt:number, issuedAt:number, proposalId:string|null
 * }} p
 */
export function buildReceiptBody(p) {
  const witness = {};
  for (const ev of [...p.events].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const t = p.witness.get(ev.id);
    if (t !== undefined) /** @type {any} */ (witness)[ev.id] = formatDate(t);
  }
  return {
    schema: RECEIPT_SCHEMA,
    id: p.id,
    scopeId: p.scopeId,
    proposalId: p.proposalId,
    components: [...p.components].sort(),
    ledgerVersion: p.ledgerVersion,
    graphHash: p.graphHash,
    prevReceiptHash: p.prevReceiptHash,
    calendar: 'calendar-days',
    events: [...p.events].sort((a, b) => (a.id < b.id ? -1 : 1)).map((e) => ({ id: e.id, kind: e.kind, task: e.task ?? null })),
    commitments: [...p.commitments]
      .sort((a, b) => (a.id < b.id ? -1 : 1))
      .map((c) => ({
        id: c.id, kind: c.kind, subject: c.subject, value: c.value, strength: c.strength, flex: c.flex ?? 0, cost: c.cost ?? 1,
        status: c.status, promise: !!c.promise, rev: c.rev, ownerId: c.owner?.accountId ?? null, fingerprint: c.fingerprint ?? null,
      })),
    assumptions: [...p.assumptions].sort(),
    verdict: { feasibility: 'HOLDS', witness },
    approvals: [...p.approvals].sort((a, b) => (a.accountId < b.accountId ? -1 : 1)),
    acceptedBy: { accountId: p.acceptedBy.accountId, channel: p.acceptedBy.channel, declaredAgent: p.acceptedBy.declaredAgent ?? null },
    sourcesCheckedAt: p.sourcesCheckedAt,
    issuedAt: p.issuedAt,
  };
}

/**
 * The text form of an MCP response drops empty (null) fields, so a receipt copied from it lacks
 * some. Put back only the fields that may be null and are absent. The result must still match the
 * signed hash exactly, so this can't make altered content pass.
 * @param {any} body
 */
export function restoreNulls(body) {
  const fill = (/** @type {any} */ o, /** @type {string[]} */ keys) => (o && typeof o === 'object' ? { ...Object.fromEntries(keys.map((k) => [k, null])), ...o } : o);
  const each = (/** @type {any} */ list, /** @type {string[]} */ keys) => (Array.isArray(list) ? list.map((x) => fill(x, keys)) : list);
  return {
    ...fill(body, ['scopeId', 'proposalId', 'prevReceiptHash']),
    acceptedBy: fill(body?.acceptedBy, ['declaredAgent']),
    events: each(body?.events, ['task']),
    commitments: each(body?.commitments, ['ownerId', 'fingerprint']),
  };
}

/** @param {any} body */
export const contentHashOf = (body) => sha256Hex(canonicalize(body));

/**
 * Sign and wrap a body into the stored receipt record (not yet written).
 * @param {any} store @param {any} body @param {{now:number}} o
 * @returns {Promise<{authorization:{status:string, needs:string[]}, [k:string]:any}>}
 */
export async function sealReceipt(store, body, { now }) {
  const contentHash = contentHashOf(body);
  const sig = await signHash(store, contentHash, { now });
  return {
    id: body.id,
    scopeId: body.scopeId || 'none', // CE strings must be non-empty
    seq: body.ledgerVersion,
    lifecycle: 'ACTIVE',
    body,
    contentHash,
    ...sig,
    authorization: { status: 'APPROVED', needs: [] },
    writeBack: 'NOT_REQUESTED',
    supersededBy: null,
    brokenBy: null,
  };
}

/** Math dimension: the witness satisfies every constraint listed in the body. @param {any} body */
export function checkMath(body) {
  try {
    const g = compile({ events: body.events.map((e) => ({ ...e, label: e.id })), commitments: body.commitments });
    if (g.invalid.length) return 'FAILED';
    /** @type {Map<string, number>} */
    const t = new Map([['z', 0]]);
    for (const [ev, d] of Object.entries(body.verdict.witness)) t.set(ev, parseDate(/** @type {string} */ (d)));
    for (const n of g.nodes) if (!t.has(n)) return 'FAILED';
    return verifyWitness(g.edges, t).ok ? 'PROVEN' : 'FAILED';
  } catch {
    return 'FAILED';
  }
}

/**
 * A Jira field that was written back (or edited by hand) to exactly the agreed value:
 * sync records the new fingerprint and bumps rev, but nothing the agreement states
 * has changed. Every field the receipt records must still match, and the source must
 * now say the agreed value.
 * @param {any} c receipt commitment @param {any} d current detail
 */
export function sourceAligned(c, d) {
  const agreed = fieldFingerprint(c.id, c.value);
  if (!agreed || (d.fingerprint ?? null) !== agreed) return false;
  return canonicalize([d.kind, d.subject, d.value, d.strength, d.flex ?? 0, d.cost ?? 1, d.status, !!d.promise, d.owner?.accountId ?? null])
    === canonicalize([c.kind, c.subject, c.value, c.strength, c.flex, c.cost, c.status, c.promise, c.ownerId]);
}

/**
 * Freshness for the caller: every listed commitment must still be at the same
 * rev and fingerprint and active. Missing reads → UNKNOWN.
 * @param {any} body
 * @param {Map<string, any|null>} current  cid → current detail (null if unreadable)
 */
export function checkFreshness(body, current) {
  /** @type {{cid:string, reason:string, from?:any, to?:any}[]} */
  const changed = [];
  let unknown = false;
  for (const c of body.commitments) {
    const d = current.get(c.id);
    if (d === undefined || d === null || d.unavailable) {
      unknown = true;
      continue;
    }
    if (d.status === 'SOURCE_DELETED') changed.push({ cid: c.id, reason: 'SOURCE_DELETED' });
    else if (d.status === 'DISMISSED') changed.push({ cid: c.id, reason: 'DISMISSED' });
    else if (d.rev !== c.rev || (d.fingerprint ?? null) !== c.fingerprint) {
      if (!sourceAligned(c, d)) changed.push({ cid: c.id, reason: 'CHANGED', from: c.value, to: d.value });
    }
  }
  if (changed.length) return { status: 'STALE', changed };
  return { status: unknown ? 'UNKNOWN' : 'CURRENT', changed };
}

/**
 * All five validity dimensions plus the write-back badge.
 * @param {any} store @param {any} record @param {Map<string, any|null>} current
 */
export async function receiptStatus(store, record, current) {
  const hashOk = contentHashOf(record.body) === record.contentHash;
  const sigOk = hashOk ? (await verifySignature(store, record)).ok : false;
  const integrity = hashOk && sigOk ? 'VALID' : 'INVALID';
  const math = checkMath(record.body);
  const authorization = record.authorization.status;
  const fresh = checkFreshness(record.body, current);
  const lifecycle = record.lifecycle;
  return {
    integrity,
    math,
    authorization,
    needsReapprovalFrom: record.authorization.needs,
    freshness: fresh.status,
    staleBecause: fresh.changed,
    lifecycle,
    supersededBy: record.supersededBy,
    writeBack: record.writeBack,
    valid: isValid({ integrity, math, authorization, freshness: fresh.status, lifecycle }),
  };
}

/** @param {{integrity:string, math:string, authorization:string, freshness:string, lifecycle:string}} s */
export function isValid(s) {
  return s.integrity === 'VALID' && s.math === 'PROVEN' && s.authorization === 'APPROVED' && s.freshness === 'CURRENT' && s.lifecycle === 'ACTIVE';
}

/**
 * The one sentence every surface shows. Never "Valid" unless isValid().
 * @param {ReturnType<typeof isValid> extends boolean ? any : never} s
 */
export function statusLine(s) {
  if (s.integrity !== 'VALID') return 'Not valid — the receipt failed its integrity check';
  if (s.math !== 'PROVEN') return 'Not valid — the recorded schedule does not satisfy its commitments';
  if (s.lifecycle === 'BROKEN') return 'Broken — the commitments no longer hold together';
  if (s.lifecycle === 'SUPERSEDED') return 'Superseded by a newer receipt';
  if (s.freshness === 'STALE') return `Stale — ${s.staleBecause.length} source${s.staleBecause.length === 1 ? '' : 's'} changed since it was issued`;
  if (s.freshness === 'UNKNOWN') return "Not confirmed — some sources couldn't be checked";
  if (s.authorization !== 'APPROVED') return `Holds — awaiting re-approval from ${s.needsReapprovalFrom.length} ${s.needsReapprovalFrom.length === 1 ? 'person' : 'people'}`;
  return 'Valid';
}
