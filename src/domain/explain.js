// @ts-check
/**
 * Human-readable proofs and verdict headlines.
 *
 * A proof (negative cycle) is rendered as a running chain of bounds, walking
 * the cycle backwards from the origin. For the canonical example:
 *   Engineering starts      ≥ Fri, Jan 8
 *   Engineering completes   ≥ Wed, Jan 20   (+12 days)
 *   Legal approves          ≥ Sat, Jan 30   (+10 days)
 *   ...
 *   Launch                  ≤ Mon, Feb 1    → contradiction: 5 days
 */
import { labelDate } from './dates.js';
import { Z } from './compile.js';

/** @typedef {import('./compile.js').Edge} Edge */
/** @typedef {import('./compile.js').Graph} Graph */
/** @typedef {import('./solver.js').Verdict} Verdict */

export const HOLDS_DISCLAIMER = 'Mathematically possible under current commitments. This is not a delivery forecast.';
export const VISIBLE_BANNER = 'This covers the commitments you can view.';

/**
 * @param {Graph} g
 * @param {string} id
 */
function eventLabel(g, id) {
  if (id === Z) return 'Origin';
  return g.events.get(id)?.label ?? id;
}

/**
 * Plain statement of one constraint edge.
 * @param {Graph} g
 * @param {Edge} e
 */
export function statement(g, e) {
  if (e.system === 'implicit') return `${eventLabel(g, e.from)} is not before ${eventLabel(g, e.to)}`;
  if (e.system === 'dmin') return `${eventLabel(g, e.from)} is on or after ${labelDate(-e.w)}`;
  if (e.system === 'dmax') return `${eventLabel(g, e.to)} is on or before ${labelDate(e.w)}`;
  switch (e.kind) {
    case 'RELEASE':
      return `${eventLabel(g, e.from)} on or after ${labelDate(-e.w)}`;
    case 'DEADLINE':
      return `${eventLabel(g, e.to)} on or before ${labelDate(e.w)}`;
    case 'DURATION':
      return `${eventLabel(g, e.from)} at least ${days(-e.w)} after ${eventLabel(g, e.to)}`;
    case 'PRECEDENCE': {
      const lag = -e.w;
      if (lag === 0) return `${eventLabel(g, e.from)} not before ${eventLabel(g, e.to)}`;
      if (lag > 0) return `${eventLabel(g, e.from)} at least ${days(lag)} after ${eventLabel(g, e.to)}`;
      return `${eventLabel(g, e.from)} no more than ${days(-lag)} before ${eventLabel(g, e.to)}`;
    }
    case 'MAX_GAP':
      return `${eventLabel(g, e.to)} within ${days(e.w)} of ${eventLabel(g, e.from)}`;
    default:
      return `${eventLabel(g, e.to)} − ${eventLabel(g, e.from)} ≤ ${e.w}`;
  }
}

/** @param {number} n */
export const days = (n) => `${n} ${Math.abs(n) === 1 ? 'day' : 'days'}`;

/**
 * Proof ledger lines for one negative cycle.
 * Walks the cycle backwards starting at the edge that enters z (if any), and
 * keeps a running lower bound: an edge i→j (t_j − t_i ≤ w) gives t_i ≥ t_j − w.
 * @param {Graph} g
 * @param {{edges: Edge[], deficit: number}} proof
 */
export function proofLines(g, proof) {
  const cyc = proof.edges;
  const n = cyc.length;
  let start = cyc.findIndex((e) => e.to === Z);
  const anchored = start !== -1;
  if (!anchored) start = 0;
  /** @type {{edgeId:string, cid:string|null, text:string, event:string, bound:number, delta:number, anchored:boolean, closing:boolean, unconfirmed:boolean}[]} */
  const lines = [];
  let bound = 0; // running lower bound of the current node (z = 0, or relative 0)
  let node = cyc[start].to;
  for (let k = 0; k < n; k++) {
    const e = cyc[(start - k + n) % n];
    // e = i → node: t_node − t_i ≤ w ⇒ t_i ≥ bound − w
    const next = bound - e.w;
    const closing = k === n - 1;
    lines.push({
      edgeId: e.id,
      cid: e.cid,
      text: statement(g, e),
      event: e.from,
      bound: next,
      delta: next - bound,
      anchored,
      closing,
      unconfirmed: e.status === 'UNCONFIRMED',
    });
    bound = next;
    node = e.from;
  }
  // After the full walk we are back at the start node with bound = deficit > 0,
  // i.e. "t ≥ t + deficit": the contradiction.
  return { lines, deficit: proof.deficit, anchored };
}

/**
 * Verdict headline that keeps every uncertainty dimension visible (A6.3).
 * @param {Verdict} v
 */
export function headline(v) {
  const parts = [];
  if (v.feasibility === 'OUT_OF_RANGE') {
    parts.push('Out of range: needs dates outside 2000–2100');
  } else if (v.feasibility === 'IMPOSSIBLE') {
    const gap = v.promise && v.promise.gap !== null && v.promise.gap > 0 ? ` by ${days(v.promise.gap)}` : '';
    if (v.dependsOnUnconfirmed.length) parts.push(`Impossible${gap} if ${v.dependsOnUnconfirmed.length} unconfirmed ${v.dependsOnUnconfirmed.length === 1 ? 'reading is' : 'readings are'} right`);
    else parts.push(`Impossible${gap}`);
  } else {
    parts.push('Holds');
    if (v.dependsOnUnconfirmed.length) parts.push(`conditional on ${v.dependsOnUnconfirmed.length} ${v.dependsOnUnconfirmed.length === 1 ? 'reading' : 'readings'}`);
  }
  const unreadable = v.missingSources.length + v.invalid.length;
  if (unreadable) parts.push(`${unreadable} ${unreadable === 1 ? 'source' : 'sources'} couldn't be read`);
  return parts.join(' · ');
}

/**
 * Machine-readable verdict summary used by every channel (UI, Rovo, MCP).
 * @param {Graph} g
 * @param {Verdict} v
 */
export function summarize(g, v) {
  const promise = v.promise
    ? {
        milestone: v.promise.milestone,
        milestoneLabel: eventLabel(g, v.promise.milestone),
        promised: labelDate(v.promise.promised),
        earliestProvable: v.promise.earliest === null ? null : labelDate(v.promise.earliest),
        gapDays: v.promise.gap,
      }
    : null;
  return {
    feasibility: v.feasibility,
    headline: headline(v),
    disclaimer: v.feasibility === 'HOLDS' ? HOLDS_DISCLAIMER : null,
    basis: v.basis,
    authoritative: v.basis === 'authoritative',
    coverage: v.basis === 'caller_visible' ? VISIBLE_BANNER : null,
    dependsOnUnconfirmed: v.dependsOnUnconfirmed,
    missingSources: v.missingSources,
    invalid: v.invalid.map((i) => ({ commitmentId: i.cid, code: i.code })),
    promise,
    proofs: v.proofs.map((p, i) => ({
      index: i + 1,
      deficitDays: p.deficit,
      label: i === 0 ? 'Proof' : 'More conflicts found — others may exist',
      lines: proofLines(g, p).lines.map((l) => ({
        commitmentId: l.cid,
        text: l.text,
        bound: l.closing
          ? `contradiction: ${days(p.deficit)}`
          : l.anchored
            ? labelDate(l.bound)
            : `${l.bound >= 0 ? '+' : ''}${l.bound} days`,
        closing: l.closing,
        unconfirmed: l.unconfirmed,
      })),
    })),
  };
}
