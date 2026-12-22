// @ts-check
/**
 * Source sync: records observed reality in the ledger (blueprint §5.6, §9.2, A6.5).
 * No approval needed; may make components infeasible (receipts then go BROKEN).
 *
 * Each update names a commitment and its newly observed state. Commitments are
 * never removed from the head: deleted sources become SOURCE_DELETED, a changed
 * quote context returns a reading to UNCONFIRMED, an owner change bumps rev.
 */
import { closedAccounts } from './privacy.js';
import { mutate, detailOp } from '../store/ledger.js';
import { fencedJobOp, fenceCheckOp } from '../store/jobs.js';
import { TxnConflictError } from '../store/errors.js';

export const SYNC_BATCH_MAX = 17; // 25 − head − journal − fence − headroom (A5)

/**
 * @typedef {{cid:string, commitment?:any, event?:any[], deleted?:boolean, value?:any, ownerId?:string|null, fingerprint?:string, contextHash?:string, sourceVersion?:number|string, unavailable?:boolean, assumption?:string}} SourceUpdate
 */

/**
 * Apply up to SYNC_BATCH_MAX observed updates in one ledger transaction.
 * New commitments are added (status from the update; readings start UNCONFIRMED).
 * @param {{store:any, now:()=>number, sleep?:(ms:number)=>Promise<void>}} deps
 * @param {SourceUpdate[]} updates
 * @param {{claim?: import('../store/jobs.js').Claim, final?: boolean, actor?: string}} [o]  final:false → fence check only (more batches follow)
 */
export async function applyUpdates(deps, updates, o = {}) {
  if (updates.length > SYNC_BATCH_MAX) throw new Error(`sync batch too large (${updates.length})`);
  // An account Atlassian reported closed is not stored again when its source is re-read.
  const isClosed = await closedAccounts(deps.store);
  updates = updates.map((u) => {
    const owner = u.commitment?.owner;
    if (!isClosed(u.ownerId) && !isClosed(owner?.accountId)) return u;
    return { ...u, ...(isClosed(u.ownerId) ? { ownerId: null } : {}), ...(isClosed(owner?.accountId) ? { commitment: { ...u.commitment, owner: { ...owner, accountId: null } } } : {}) };
  });
  return mutate(deps.store, async (state) => {
    const byId = new Map(state.commitments.map((c) => [c.id, c]));
    const events = new Map(state.events.map((e) => [e.id, e]));
    /** @type {import('../store/memory.js').TxnOp[]} */
    const ops = [];
    const changed = [];
    for (const u of updates) {
      for (const ev of u.event ?? []) if (!events.has(ev.id)) events.set(ev.id, ev);
      const cur = byId.get(u.cid);
      if (!cur) {
        if (!u.commitment || u.deleted) continue;
        const d = { ...u.commitment, ...(u.assumption ? { assumption: u.assumption } : {}), id: u.cid, rev: 1, fingerprint: u.fingerprint ?? null, contextHash: u.contextHash ?? null, sourceVersion: u.sourceVersion ?? null, observedAt: deps.now() };
        byId.set(u.cid, headOf(d));
        ops.push(detailOp(d, null));
        changed.push(u.cid);
        continue;
      }
      const d = await deps.store.get('commitment', u.cid);
      if (!d || d.rev !== cur.rev) throw new TxnConflictError('detail moved during sync');
      // Older source versions are no-ops (events are hints; ordering by version). The same
      // version is too, unless it brings back a source that was unreadable or removed.
      if (u.sourceVersion !== undefined && d.sourceVersion !== null && d.sourceVersion !== undefined) {
        const order = compareVersion(u.sourceVersion, d.sourceVersion);
        const returning = !u.unavailable && !u.deleted && (!!d.unavailable || d.status === 'SOURCE_DELETED');
        if (order < 0 || (order === 0 && !returning)) continue;
      }
      const next = { ...d };
      // The value stays in force, but nothing may treat it as current until the
      // source is read again. A new revision, like every change to a record.
      if (u.unavailable) {
        if (!d.unavailable) {
          next.unavailable = true;
          next.rev = d.rev + 1;
          byId.set(u.cid, headOf(next));
          ops.push(detailOp(next, d.rev));
          changed.push(u.cid);
        }
        continue;
      }
      let material = false;
      const restored = !!d.unavailable;
      delete next.unavailable;
      if (u.deleted) {
        if (d.status !== 'SOURCE_DELETED') {
          next.status = 'SOURCE_DELETED';
          material = true;
        }
      } else {
        // A source speaks only when its fingerprint changes: an unchanged source never
        // overwrites a value the ledger holds (e.g. one negotiated and accepted).
        const sourceChanged = u.fingerprint === undefined || u.fingerprint !== d.fingerprint;
        if (sourceChanged && u.value !== undefined && u.value !== d.value) {
          next.value = u.value;
          material = true;
        }
        if (u.fingerprint !== undefined && u.fingerprint !== d.fingerprint) {
          next.fingerprint = u.fingerprint;
          material = true;
        }
        if (u.ownerId !== undefined && u.ownerId !== (d.owner?.accountId ?? null)) {
          next.owner = { ...(d.owner ?? {}), accountId: u.ownerId };
          material = true;
        }
        if (u.contextHash !== undefined && u.contextHash !== d.contextHash) {
          next.contextHash = u.contextHash;
          if (d.source?.type === 'text' && d.status === 'CONFIRMED') next.status = 'UNCONFIRMED';
          material = true;
        }
        if (d.status === 'SOURCE_DELETED') {
          next.status = d.source?.type === 'text' ? 'UNCONFIRMED' : 'CONFIRMED';
          material = true;
        }
      }
      if (u.sourceVersion !== undefined) next.sourceVersion = u.sourceVersion;
      if (!material && !restored) continue;
      next.rev = d.rev + 1;
      next.observedAt = deps.now();
      byId.set(u.cid, headOf(next));
      ops.push(detailOp(next, d.rev));
      changed.push(u.cid);
    }
    const finishing = !!o.claim && o.final !== false;
    if (o.claim) ops.push(/** @type {any} */ (finishing ? fencedJobOp(o.claim, 'SUCCEEDED', { finishedAt: deps.now() }) : fenceCheckOp(o.claim)));
    // Nothing observed: no ledger version and no journal entry. A finishing job is still
    // completed under its fence, in one transaction conditioned on the head just read.
    if (changed.length === 0) return { abort: { changed: [] }, unchanged: finishing, ops: finishing ? ops : [], journal: { type: 'SOURCE_SYNC', actor: 'app' } };
    return {
      model: { events: [...events.values()], commitments: [...byId.values()] },
      ops,
      journal: { type: 'SOURCE_SYNC', actor: o.actor ?? 'app', summary: `${changed.length} commitment${changed.length === 1 ? '' : 's'} updated from sources` },
      result: { changed },
    };
  }, { sleep: deps.sleep });
}

/** @param {number|string} a @param {number|string} b */
function compareVersion(a, b) {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0;
}

/** Head projection of a detail record. @param {any} d */
export function headOf(d) {
  const { owner, source, label, fingerprint, contextHash, sourceVersion, observedAt, quote, reading, ...rest } = d;
  return { ...rest, src: d.src ?? null };
}
