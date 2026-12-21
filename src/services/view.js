// @ts-check
/**
 * Per-caller views (rule D0, A4): every value shown to a caller is computed
 * from the caller-visible subgraph only. Hidden commitments are simply absent;
 * the H6 banner is always shown, whether or not anything is hidden.
 */
import { getMany } from '../store/many.js';
import { canonicalize } from '../domain/canonical.js';
import { hashOf } from '../domain/canonical.js';
import { touchedEvents } from '../domain/ids.js';
import { anchorsOf } from '../authz/oracle.js';
import { ImpasseError } from '../store/errors.js';

/**
 * @param {ReturnType<import('../authz/oracle.js').createOracle>} oracle
 * @param {string} principal
 * @param {{events:any[], commitments:any[]}} model  head model (commitments carry `src`)
 * @param {{onlyCids?: Set<string>}} [opts]
 */
export async function visibleModel(oracle, principal, model, opts = {}) {
  const commitments = opts.onlyCids ? model.commitments.filter((c) => opts.onlyCids?.has(c.id)) : model.commitments;
  const taskAnchor = (/** @type {any} */ e) => (e.task ? `i:${e.task}` : null);
  const anchors = new Set();
  for (const c of commitments) for (const a of anchorsOf(c.src)) anchors.add(a);
  for (const e of model.events) {
    const a = taskAnchor(e);
    if (a) anchors.add(a);
  }
  const seen = await oracle.visible(principal, [...anchors]);
  // A product that cannot be asked (not connected, failing) must not look like an
  // empty one: refuse, rather than answer without its commitments.
  if (oracle.errors > 0) throw new ImpasseError('SOURCE_AUTH_UNAVAILABLE', "Impasse couldn't check your access to Jira or Confluence, so nothing is shown. Check that both are connected and try again.");
  const eventOk = new Map();
  for (const e of model.events) {
    const a = taskAnchor(e);
    eventOk.set(e.id, a ? seen.has(a) : null); // null: milestone, decided by commitments
  }
  const visibleCommitments = commitments.filter((c) => {
    const as = anchorsOf(c.src);
    if (as.length === 0) return false; // unanchored data is never disclosed
    if (!as.every((a) => seen.has(a))) return false;
    return touchedEvents(c).every((ev) => eventOk.get(ev) !== false && eventOk.has(ev));
  });
  const milestoneOk = new Set();
  for (const c of visibleCommitments) for (const ev of touchedEvents(c)) if (eventOk.get(ev) === null) milestoneOk.add(ev);
  const events = model.events.filter((e) => eventOk.get(e.id) === true || milestoneOk.has(e.id));
  const cids = visibleCommitments.map((c) => c.id).sort();
  return {
    model: { events, commitments: visibleCommitments },
    visibleCids: new Set(cids),
    visibleSetHash: hashOf({ cids, events: events.map((e) => e.id).sort() }),
    oracleErrors: oracle.errors,
  };
}

/**
 * Owner, source and label live in the detail records, not in the compact ledger
 * head. Join them for display and ownership checks. Pass only commitments that
 * `visibleModel` returned (D0); head values are kept, so verdicts are unchanged.
 * @param {any} store @param {any[]} commitments
 */
export async function withDetails(store, commitments) {
  const details = await getMany(store, 'commitment', commitments.map((c) => c.id));
  return commitments.map((c, i) => {
    const d = details[i];
    return d ? { ...c, owner: d.owner, source: d.source, label: d.label, ...(d.unavailable ? { unavailable: true } : {}) } : c;
  });
}

/** The machine-readable basis fields every response carries (A4). */
export const CALLER_VISIBLE = Object.freeze({
  basis: 'caller_visible',
  authoritative: false,
  coverage: 'caller_visible_only',
  note: "This shows only what you can open. Agreements are checked against everything, including items you can't open, so one that looks fine here can still be refused.",
});
export const AUTHORITATIVE = Object.freeze({ basis: 'authoritative', authoritative: true });

/**
 * A scope's commitments, including readings that replaced one of them after the
 * page was reworded (services/fingerprint.js): same page, kind and subject as a
 * member that is no longer at its source.
 * @param {{members:string[]}} scope @param {{commitments:any[]}} head
 * @returns {Set<string>}
 */
export function membersOf(scope, head) {
  const ids = new Set(scope.members);
  const slot = (/** @type {any} */ c) => c.id.startsWith('t:page:') && `${c.id.split(':')[2]}|${c.kind}|${canonicalize(c.subject)}`;
  const gone = new Set(head.commitments.filter((c) => ids.has(c.id) && c.status === 'SOURCE_DELETED').map(slot).filter(Boolean));
  for (const c of head.commitments) if (c.status !== 'SOURCE_DELETED' && gone.has(slot(c))) ids.add(c.id);
  return ids;
}
