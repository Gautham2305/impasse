// @ts-check
/**
 * z-free components (blueprint §5.1). Two events are in one component when a
 * commitment or implicit edge joins them directly (edges through z and domain
 * edges are ignored). Every simple cycle visits z at most once, so a cycle lies
 * inside one component plus z: the ledger is feasible iff every component is.
 */
import { Z, compile } from './compile.js';
import { findNegativeCycle, analyze, intrinsicEdges } from './solver.js';

/** @typedef {import('./compile.js').Graph} Graph */

/** @param {Graph} g */
export function componentIndex(g) {
  /** @type {Map<string, string>} */
  const parent = new Map();
  const find = (/** @type {string} */ x) => {
    let r = x;
    while (parent.get(r) !== r) r = /** @type {string} */ (parent.get(r));
    let y = x;
    while (parent.get(y) !== r) {
      const next = /** @type {string} */ (parent.get(y));
      parent.set(y, r);
      y = next;
    }
    return r;
  };
  for (const n of g.nodes) if (n !== Z) parent.set(n, n);
  for (const e of g.edges) {
    if (e.from === Z || e.to === Z) continue;
    if (!parent.has(e.from) || !parent.has(e.to)) continue;
    const a = find(e.from);
    const b = find(e.to);
    if (a !== b) {
      // smallest id becomes root: component ids are stable and deterministic
      if (a < b) parent.set(b, a);
      else parent.set(a, b);
    }
  }
  /** @type {Map<string, string>} */
  const compOf = new Map();
  /** @type {Map<string, string[]>} */
  const members = new Map();
  for (const n of parent.keys()) {
    const r = find(n);
    compOf.set(n, r);
    if (!members.has(r)) members.set(r, []);
    /** @type {string[]} */ (members.get(r)).push(n);
  }
  for (const list of members.values()) list.sort();
  return { compOf, members };
}

/**
 * Restrict a compiled graph to a set of components (plus z).
 * @param {Graph} g
 * @param {Set<string>} comps
 * @param {ReturnType<typeof componentIndex>} [idx]
 * @returns {Graph}
 */
export function restrict(g, comps, idx = componentIndex(g)) {
  const keep = new Set([Z]);
  for (const c of comps) for (const n of idx.members.get(c) || []) keep.add(n);
  const edges = g.edges.filter((e) => keep.has(e.from) && keep.has(e.to));
  const cids = new Set(edges.map((e) => e.cid).filter(Boolean));
  return {
    ...g,
    nodes: g.nodes.filter((n) => keep.has(n)),
    edges,
    commitments: new Map([...g.commitments].filter(([id]) => cids.has(id))),
  };
}

/**
 * The part of a model that these events can affect. Work with no path to them (another
 * team's analysis in the same site ledger) says nothing about a change to them.
 * @param {{events:any[], commitments:any[]}} model @param {Iterable<string>} eventIds
 * @returns {{graph: Graph, components: string[]}}
 */
export function affectedGraph(model, eventIds) {
  const g = compile(model);
  const idx = componentIndex(g);
  const comps = new Set([...eventIds].map((ev) => idx.compOf.get(ev)).filter((c) => c !== undefined));
  return { graph: restrict(g, comps, idx), components: [...comps].sort() };
}

/**
 * Accept-time safety check (A1): every component that contains a touched event
 * must be feasible in the post-change model, whatever its state before.
 * Dismissed / source-deleted commitments are not part of the model.
 * @param {{events:any[], commitments:any[]}} modelAfter
 * @param {Iterable<string>} touchedEventIds
 * @returns {{ok:true, components:string[], graph:Graph} | {ok:false, reason:'IMPOSSIBLE'|'OUT_OF_RANGE'|'INVALID', components:string[], graph:Graph, verdict:any}}
 */
export function acceptCheck(modelAfter, touchedEventIds) {
  const { graph: sub, components } = affectedGraph(modelAfter, touchedEventIds);
  if (findNegativeCycle(sub.nodes, sub.edges) === null) return { ok: true, components, graph: sub };
  const verdict = analyze(sub);
  const intrinsicInfeasible = findNegativeCycle(sub.nodes, intrinsicEdges(sub.edges)) !== null;
  return { ok: false, reason: intrinsicInfeasible ? 'IMPOSSIBLE' : 'OUT_OF_RANGE', components, graph: sub, verdict };
}

/**
 * Commitments in the z-free components that contain any of these events
 * (the "affected components" whose sources accept re-reads, §5.5 step 2).
 * @param {{events:any[], commitments:any[]}} model @param {Iterable<string>} eventIds
 * @returns {string[]}
 */
export function cidsInComponentsOf(model, eventIds) {
  const g = compile(model);
  const { compOf } = componentIndex(g);
  const comps = new Set([...eventIds].map((e) => compOf.get(e)).filter(Boolean));
  const out = new Set();
  for (const e of g.edges) if (e.cid && (comps.has(compOf.get(e.from)) || comps.has(compOf.get(e.to)))) out.add(e.cid);
  return [...out].sort();
}
