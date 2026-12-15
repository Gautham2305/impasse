// @ts-check
/**
 * Per-caller views (rule D0, A4): every value shown to a caller is computed
 * from the caller-visible subgraph only. Hidden commitments are simply absent;
 * the H6 banner is always shown, whether or not anything is hidden.
 */
import { hashOf } from '../domain/canonical.js';
import { touchedEvents } from '../domain/ids.js';
import { anchorsOf } from '../authz/oracle.js';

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

/** The machine-readable basis fields every response carries (A4). */
export const CALLER_VISIBLE = Object.freeze({
  basis: 'caller_visible',
  authoritative: false,
  coverage: 'caller_visible_only',
  note: 'This covers the commitments you can view. Acceptance is checked against the full ledger and may be refused.',
});
export const AUTHORITATIVE = Object.freeze({ basis: 'authoritative', authoritative: true });
