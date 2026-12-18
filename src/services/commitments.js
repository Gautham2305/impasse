// @ts-check
/**
 * Owner actions on recorded commitments (blueprint §1 "Reading", "Lever"; §2.2).
 *
 *  - confirmReading: the owner of a text reading (the owner of the page it was read
 *    from) confirms it, or dismisses it. Confirmed readings count as confirmed in
 *    verdicts; dismissed ones leave the network (and are not re-proposed by sync).
 *  - declareLever: the owner of a confirmed commitment declares it NEGOTIABLE with
 *    a flexibility (days) and a cost per day, or makes it HARD again. Sync never
 *    sets or clears levers.
 *
 * Both are ledger mutations (L1). Both bump rev, so any pending approval whose
 * binding covers the commitment is re-bound (A4/A6.5). The caller must be able to
 * view every source of the commitment; otherwise it does not exist for them.
 *
 *  - releaseSource: the one exception to that rule. If the delete event of a source
 *    was missed, nobody can see it any more, so the commitment stays unavailable and
 *    blocks acceptance. Its owner (a Jira administrator if it has none) can take it
 *    out of force, only after a fresh read still fails and only if they cannot see
 *    the source either. It is journalled, and a later successful read restores it.
 */
import { mutate, detailOp } from '../store/ledger.js';
import { ImpasseError, TxnConflictError } from '../store/errors.js';
import { anchorsOf } from '../authz/oracle.js';
import { headOf } from './sync.js';
import { readHead } from '../store/ledger.js';
import { getMany } from '../store/many.js';

const MAX_FLEX = 365;
const MAX_COST = 100;

/** @param {any} deps @param {string} principal @param {string} cid */
async function loadOwned(deps, principal, cid) {
  if (!principal) throw new ImpasseError('UNAUTHENTICATED', 'Sign in to change commitments.');
  if (typeof cid !== 'string' || cid.length === 0 || cid.length > 120) throw new ImpasseError('INVALID_INPUT', 'Name a commitment.');
  const d = await deps.store.get('commitment', cid);
  if (!d) throw new ImpasseError('NOT_FOUND', 'No such commitment.');
  const anchors = anchorsOf(d.src);
  const visible = await deps.oracle.visible(principal, anchors);
  if (anchors.length === 0 || visible.size !== anchors.length) throw new ImpasseError('NOT_FOUND', 'No such commitment.');
  if ((d.owner?.accountId ?? null) !== principal) throw new ImpasseError('FORBIDDEN', 'Only the owner of this commitment can change it here.');
  return d;
}

/**
 * Write one detail change through the ledger, re-checking rev inside the transaction.
 * @param {any} deps @param {string} principal @param {string} cid @param {(d:any)=>any|null} change returns the next detail, or null for no-op
 * @param {string} type journal type @param {string} summary
 */
async function commit(deps, principal, cid, change, type, summary) {
  const out = await mutate(deps.store, async (state) => {
    const cur = state.commitments.find((c) => c.id === cid);
    const d = await deps.store.get('commitment', cid);
    if (!cur || !d || d.rev !== cur.rev) throw new TxnConflictError('detail moved');
    const next = change(d);
    if (!next) return { abort: { changed: false, rev: d.rev }, journal: { type: 'X', actor: principal } };
    const detail = { ...next, rev: d.rev + 1 };
    return {
      model: { events: state.events, commitments: state.commitments.map((c) => (c.id === cid ? headOf(detail) : c)) },
      ops: [detailOp(detail, d.rev)],
      journal: { type, actor: principal, ref: cid, summary },
      result: { changed: true, rev: detail.rev },
    };
  }, { sleep: deps.sleep });
  return out.result;
}

/**
 * @param {any} deps {store, oracle, now, sleep?}
 * @param {string} principal
 * @param {{cid:string, decision:'confirm'|'dismiss'}} input
 */
export async function confirmReading(deps, principal, input) {
  const decision = input?.decision === 'dismiss' ? 'dismiss' : input?.decision === 'confirm' ? 'confirm' : null;
  if (!decision) throw new ImpasseError('INVALID_INPUT', 'Choose confirm or dismiss.');
  const d = await loadOwned(deps, principal, String(input.cid ?? ''));
  if (d.source?.type !== 'text') throw new ImpasseError('INVALID_INPUT', 'Only readings from page text need confirming.');
  if (d.status === 'SOURCE_DELETED') throw new ImpasseError('INVALID_INPUT', 'The source of this reading was deleted.');
  if ((d.flags ?? []).includes('UNSUPPORTED_UNIT') && decision === 'confirm') {
    throw new ImpasseError('INVALID_INPUT', 'This reading counts business days. Edit the page to state calendar days, then confirm.');
  }
  const target = decision === 'confirm' ? 'CONFIRMED' : 'DISMISSED';
  const r = await commit(
    deps, principal, d.id,
    (cur) => (cur.status === target ? null : { ...cur, status: target, reviewedBy: principal, reviewedAt: deps.now() }),
    decision === 'confirm' ? 'CONFIRM' : 'DISMISS',
    decision === 'confirm' ? 'Reading confirmed by its owner' : 'Reading dismissed by its owner',
  );
  return { cid: d.id, status: target, changed: r.changed, rev: r.rev };
}

/**
 * @param {any} deps
 * @param {string} principal
 * @param {{cid:string, strength:'HARD'|'NEGOTIABLE', flex?:number, cost?:number}} input
 */
export async function declareLever(deps, principal, input) {
  const strength = input?.strength === 'NEGOTIABLE' ? 'NEGOTIABLE' : input?.strength === 'HARD' ? 'HARD' : null;
  if (!strength) throw new ImpasseError('INVALID_INPUT', 'Choose HARD or NEGOTIABLE.');
  const flex = /** @type {number} */ (strength === 'NEGOTIABLE' ? input.flex : 0);
  const cost = strength === 'NEGOTIABLE' ? input.cost ?? 1 : 1;
  if (!Number.isSafeInteger(flex) || flex < (strength === 'NEGOTIABLE' ? 1 : 0) || flex > MAX_FLEX) {
    throw new ImpasseError('INVALID_INPUT', `Flexibility is a whole number of days from 1 to ${MAX_FLEX}.`);
  }
  if (!Number.isSafeInteger(cost) || cost < 1 || cost > MAX_COST) throw new ImpasseError('INVALID_INPUT', `Cost per day is a whole number from 1 to ${MAX_COST}.`);
  const d = await loadOwned(deps, principal, String(input.cid ?? ''));
  if (d.status !== 'CONFIRMED') throw new ImpasseError('INVALID_INPUT', 'Confirm this reading before declaring how far it can move.');
  const r = await commit(
    deps, principal, d.id,
    (cur) => (cur.strength === strength && (cur.flex ?? 0) === flex && (cur.cost ?? 1) === cost ? null : { ...cur, strength, flex, cost }),
    'LEVER',
    strength === 'NEGOTIABLE' ? `Declared negotiable by up to ${flex} day${flex === 1 ? '' : 's'}` : 'Declared hard',
  );
  return { cid: d.id, strength, flex, cost, changed: r.changed, rev: r.rev };
}

/**
 * The owner of a confirmed deadline marks it as a promise (a date made to someone
 * outside the plan, e.g. Sales to a customer) or clears the mark. Verdicts then
 * report "impossible by N days" and the earliest provable date against it.
 * @param {any} deps @param {string} principal @param {{cid:string, promise:boolean}} input
 */
export async function markPromise(deps, principal, input) {
  if (typeof input?.promise !== 'boolean') throw new ImpasseError('INVALID_INPUT', 'Say whether this is a promise.');
  const d = await loadOwned(deps, principal, String(input.cid ?? ''));
  if (d.kind !== 'DEADLINE') throw new ImpasseError('INVALID_INPUT', 'Only a deadline can be a promise.');
  if (d.status !== 'CONFIRMED') throw new ImpasseError('INVALID_INPUT', 'Confirm this reading before marking it as a promise.');
  const want = input.promise;
  const r = await commit(
    deps, principal, d.id,
    (cur) => {
      if (!!cur.promise === want) return null;
      const next = { ...cur };
      if (want) next.promise = true;
      else delete next.promise;
      return next;
    },
    'PROMISE',
    want ? 'Marked as a promise' : 'No longer a promise',
  );
  return { cid: d.id, promise: want, changed: r.changed, rev: r.rev };
}

const inForce = (/** @type {any} */ c) => c.status !== 'SOURCE_DELETED' && c.status !== 'DISMISSED';

/** May this principal release it: its owner, or a Jira administrator when it has none. */
async function mayRelease(/** @type {any} */ deps, /** @type {string} */ principal, /** @type {any} */ d, /** @type {{admin?: boolean}} */ memo) {
  const owner = d.owner?.accountId ?? null;
  if (owner) return owner === principal;
  if (memo.admin === undefined) memo.admin = !!(await deps.isAdmin?.());
  return memo.admin;
}

/**
 * The caller's commitments whose source could not be read. Ids and kinds only: the
 * caller may no longer be allowed to see what these commitments say.
 * @param {any} deps {store, isAdmin?} @param {string} principal
 */
export async function listUnreadable(deps, principal) {
  if (!principal) throw new ImpasseError('UNAUTHENTICATED', 'Sign in to change commitments.');
  const ids = (await readHead(deps.store)).commitments.filter(inForce).map((c) => c.id);
  const details = await getMany(deps.store, 'commitment', ids);
  const memo = {};
  const out = [];
  for (const d of details) if (d?.unavailable && (await mayRelease(deps, principal, d, memo))) out.push({ cid: d.id, kind: d.kind });
  return out;
}

/**
 * @param {any} deps {store, oracle, now, refreshSources, isAdmin?, sleep?}
 * @param {string} principal @param {{cid:string, confirm:boolean}} input
 */
export async function releaseSource(deps, principal, input) {
  if (!principal) throw new ImpasseError('UNAUTHENTICATED', 'Sign in to change commitments.');
  const cid = String(input?.cid ?? '');
  if (!cid || cid.length > 120) throw new ImpasseError('INVALID_INPUT', 'Name a commitment.');
  const d = await deps.store.get('commitment', cid);
  if (!d || !(await mayRelease(deps, principal, d, {}))) throw new ImpasseError('NOT_FOUND', 'No such commitment.');
  if (input.confirm !== true) throw new ImpasseError('INVALID_INPUT', 'Confirm that this source no longer exists.');
  if (!d.unavailable || !inForce(d)) throw new ImpasseError('INVALID_INPUT', 'The source of this commitment can be read, so there is nothing to release.');
  // A fresh read first: an outage that has passed must not cost a commitment.
  const fresh = await deps.refreshSources([cid]);
  if (!fresh.unavailable.includes(cid)) throw new ImpasseError('INVALID_INPUT', 'The source can be read again. Nothing was released.');
  const anchors = anchorsOf(d.src);
  const visible = await deps.oracle.visible(principal, anchors);
  if (deps.oracle.errors > 0) throw new ImpasseError('SOURCE_AUTH_UNAVAILABLE', "Impasse couldn't check your access to Jira or Confluence, so nothing was released.");
  if (visible.size === anchors.length) throw new ImpasseError('INVALID_INPUT', "You can still open this source, so it was not deleted. Give Impasse access to it instead.");
  const r = await commit(
    deps, principal, cid,
    (cur) => {
      if (!cur.unavailable || !inForce(cur)) return null;
      // sourceVersion is cleared so that any later successful read brings it back.
      const next = { ...cur, status: 'SOURCE_DELETED', sourceVersion: null, releasedBy: principal, releasedAt: deps.now() };
      delete next.unavailable;
      return next;
    },
    'RELEASE_SOURCE',
    'Released: its source can no longer be read',
  );
  return { cid, status: 'SOURCE_DELETED', changed: r.changed, rev: r.rev };
}
