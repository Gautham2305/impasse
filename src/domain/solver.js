// @ts-check
/**
 * Deterministic STN solver.
 *
 * - Infeasibility ⇔ the distance graph has a negative cycle. A simple negative
 *   cycle is A minimal infeasible subset (removing any edge leaves a set of
 *   paths, which is always feasible). It is not necessarily the smallest one.
 * - Proofs are searched on the INTRINSIC graph (commitments + implicit edges,
 *   no domain bounds), so they never cite an artificial bound (A6.1).
 * - Earliest/latest times and the witness come from the domain-bounded graph,
 *   so they are always finite.
 * - Same input ⇒ same certificate: edges are processed in sorted id order and
 *   cycles are rotated to start at their smallest edge id.
 */
import { Z, isDomainEdge, withoutEdges } from './compile.js';

/** @typedef {import('./compile.js').Edge} Edge */
/** @typedef {import('./compile.js').Graph} Graph */

/**
 * Integer-indexed view of a graph for fast label-correcting runs.
 * @param {string[]} nodes
 * @param {Edge[]} edges
 * @param {boolean} reverse
 */
function indexGraph(nodes, edges, reverse) {
  /** @type {Map<string, number>} */
  const ids = new Map();
  /** @type {string[]} */
  const names = [];
  const add = (/** @type {string} */ x) => {
    if (!ids.has(x)) {
      ids.set(x, names.length);
      names.push(x);
    }
  };
  for (const n of nodes) add(n);
  for (const e of edges) {
    add(e.from);
    add(e.to);
  }
  const N = names.length;
  const tail = new Int32Array(edges.length); // node the edge is scanned from
  const head = new Int32Array(edges.length); // node the edge relaxes
  /** @type {number[][]} */
  const adj = Array.from({ length: N }, () => []);
  edges.forEach((e, i) => {
    const a = /** @type {number} */ (ids.get(reverse ? e.to : e.from));
    const b = /** @type {number} */ (ids.get(reverse ? e.from : e.to));
    tail[i] = a;
    head[i] = b;
    adj[a].push(i); // edges are already in deterministic order
  });
  return { ids, names, N, tail, head, adj };
}

/**
 * Search the predecessor graph for a cycle reachable from `start`.
 * Every cycle of a label-correcting predecessor graph has negative weight;
 * the weight is still checked before the cycle is returned.
 * @param {Int32Array} pred  edge index per node, −1 if none
 * @param {Int32Array} tail
 * @param {Edge[]} edges
 * @param {number} start
 * @returns {Edge[]|null}
 */
function predecessorCycle(pred, tail, edges, start) {
  const seen = new Map();
  let v = start;
  let steps = 0;
  while (v !== -1 && !seen.has(v)) {
    seen.set(v, steps++);
    const ei = pred[v];
    v = ei === -1 ? -1 : tail[ei];
  }
  if (v === -1) return null;
  /** @type {Edge[]} */
  const back = [];
  let u = v;
  do {
    const ei = pred[u];
    back.push(edges[ei]);
    u = tail[ei];
  } while (u !== v && back.length <= pred.length);
  const cycle = back.reverse();
  return cycleWeight(cycle) < 0 ? canonicalCycle(cycle) : null;
}

/**
 * Reverse-postorder of an iterative DFS (topological order when the graph is
 * acyclic). Processing nodes in this order makes label-correcting passes
 * converge in a handful of passes on the chain-like networks Impasse sees.
 * @param {number} N
 * @param {number[][]} adj
 * @param {Int32Array} head
 * @param {number[]} roots
 */
function dfsOrder(N, adj, head, roots) {
  const state = new Uint8Array(N); // 0 new, 1 open, 2 done
  const post = [];
  const stack = [];
  const cursor = new Int32Array(N);
  for (const r of roots) {
    if (state[r]) continue;
    stack.push(r);
    state[r] = 1;
    while (stack.length) {
      const v = stack[stack.length - 1];
      if (cursor[v] < adj[v].length) {
        const t = head[adj[v][cursor[v]++]];
        if (!state[t]) {
          state[t] = 1;
          stack.push(t);
        }
      } else {
        state[v] = 2;
        post.push(v);
        stack.pop();
      }
    }
  }
  return post.reverse();
}

/**
 * Any cycle in the predecessor graph (each node has at most one predecessor).
 * Every such cycle of a label-correcting run has negative weight; checked anyway.
 * @param {Int32Array} pred
 * @param {Int32Array} tail
 * @param {Edge[]} edges
 * @returns {Edge[]|null}
 */
function anyPredecessorCycle(pred, tail, edges) {
  const N = pred.length;
  const color = new Int32Array(N); // 0 unvisited, otherwise walk id
  const done = new Uint8Array(N);
  let walk = 0;
  for (let s = 0; s < N; s++) {
    if (done[s]) continue;
    walk++;
    let v = s;
    while (v !== -1 && !done[v] && color[v] !== walk) {
      color[v] = walk;
      const ei = pred[v];
      v = ei === -1 ? -1 : tail[ei];
    }
    if (v !== -1 && !done[v] && color[v] === walk) {
      /** @type {Edge[]} */
      const back = [];
      let u = v;
      do {
        const ei = pred[u];
        back.push(edges[ei]);
        u = tail[ei];
      } while (u !== v);
      const cycle = back.reverse();
      if (cycleWeight(cycle) < 0) return canonicalCycle(cycle);
    }
    // mark this walk's nodes as done
    let u = s;
    while (u !== -1 && !done[u]) {
      done[u] = 1;
      const ei = pred[u];
      u = ei === -1 ? -1 : tail[ei];
    }
  }
  return null;
}

/**
 * Ordered-pass label-correcting core shared by cycle detection and shortest paths.
 * @param {ReturnType<typeof indexGraph>} ix
 * @param {Edge[]} edges
 * @param {Float64Array} dist   initial labels (modified)
 * @param {Uint8Array} active   initially active nodes (modified)
 * @param {number[]} order
 * @returns {{converged: boolean, pred: Int32Array, cycle: Edge[]|null}}
 */
function relaxPasses(ix, edges, dist, active, order) {
  const { N, tail, head, adj } = ix;
  const pred = new Int32Array(N).fill(-1);
  for (let pass = 0; pass <= N + 1; pass++) {
    let changed = false;
    for (const v of order) {
      if (!active[v]) continue;
      active[v] = 0;
      const dv = dist[v];
      for (const ei of adj[v]) {
        const t = head[ei];
        const cand = dv + edges[ei].w;
        if (cand < dist[t]) {
          dist[t] = cand;
          pred[t] = ei;
          active[t] = 1;
          changed = true;
        }
      }
    }
    if (!changed) return { converged: true, pred, cycle: null };
    const cycle = anyPredecessorCycle(pred, tail, edges);
    if (cycle) return { converged: false, pred, cycle };
  }
  return { converged: false, pred, cycle: null };
}

/**
 * Find one negative cycle anywhere in the graph (virtual source with 0-edges to
 * every node, so disconnected parts are covered). Returns the cycle's edges in
 * forward order (e[k].to === e[k+1].from, last.to === first.from), or null.
 * Label-correcting passes in DFS order with a predecessor-graph cycle check
 * after every pass; falls back to the classic algorithm if ever inconclusive.
 * @param {string[]} nodes
 * @param {Edge[]} edges  must be in deterministic order
 * @returns {Edge[]|null}
 */
export function findNegativeCycle(nodes, edges) {
  const ix = indexGraph(nodes, edges, false);
  const order = dfsOrder(ix.N, ix.adj, ix.head, Array.from({ length: ix.N }, (_, i) => i));
  const dist = new Float64Array(ix.N);
  const active = new Uint8Array(ix.N).fill(1);
  const res = relaxPasses(ix, edges, dist, active, order);
  if (res.converged) return null;
  return res.cycle ?? findNegativeCycleClassic(nodes, edges);
}

/**
 * Classic pass-based Bellman–Ford with virtual source (fallback and reference).
 * @param {string[]} nodes
 * @param {Edge[]} edges
 * @returns {Edge[]|null}
 */
export function findNegativeCycleClassic(nodes, edges) {
  const { N, tail, head } = indexGraph(nodes, edges, false);
  const dist = new Float64Array(N);
  const pred = new Int32Array(N).fill(-1);
  let last = -1;
  for (let pass = 0; pass <= N; pass++) {
    last = -1;
    for (let ei = 0; ei < edges.length; ei++) {
      const cand = dist[tail[ei]] + edges[ei].w;
      if (cand < dist[head[ei]]) {
        dist[head[ei]] = cand;
        pred[head[ei]] = ei;
        last = head[ei];
      }
    }
    if (last === -1) return null;
  }
  for (const start of [last, ...Array.from({ length: N }, (_, i) => i)]) {
    const cyc = predecessorCycle(pred, tail, edges, start);
    if (cyc) return cyc;
  }
  throw new Error('findNegativeCycle: relaxation persisted but no negative predecessor cycle found');
}

/**
 * Rotate a cycle so it starts at its smallest edge id (stable certificates).
 * @param {Edge[]} cycle
 */
export function canonicalCycle(cycle) {
  let best = 0;
  for (let i = 1; i < cycle.length; i++) if (cycle[i].id < cycle[best].id) best = i;
  return [...cycle.slice(best), ...cycle.slice(0, best)];
}

/** @param {Edge[]} cycle */
export const cycleWeight = (cycle) => cycle.reduce((s, e) => s + e.w, 0);

/**
 * Single-source shortest paths (ordered-pass Bellman–Ford). Assumes no negative
 * cycle is reachable; throws if one is detected (callers check feasibility first).
 * @param {string[]} nodes
 * @param {Edge[]} edges
 * @param {string} source
 * @param {boolean} reverse  if true, run on the reversed graph (distances TO source)
 * @returns {{dist: Map<string, number>, pred: Map<string, Edge>}}
 */
export function shortestPaths(nodes, edges, source, reverse) {
  const ix = indexGraph([source, ...nodes], edges, reverse);
  const s = /** @type {number} */ (ix.ids.get(source));
  const order = dfsOrder(ix.N, ix.adj, ix.head, [s, ...Array.from({ length: ix.N }, (_, i) => i)]);
  const d = new Float64Array(ix.N).fill(Infinity);
  d[s] = 0;
  const active = new Uint8Array(ix.N);
  active[s] = 1;
  const res = relaxPasses(ix, edges, d, active, order);
  if (!res.converged) throw new Error('shortestPaths: negative cycle reachable from source');
  /** @type {Map<string, number>} */
  const dist = new Map();
  /** @type {Map<string, Edge>} */
  const pred = new Map();
  for (let i = 0; i < ix.N; i++) {
    dist.set(ix.names[i], d[i]);
    if (res.pred[i] !== -1) pred.set(ix.names[i], edges[res.pred[i]]);
  }
  return { dist, pred };
}

/**
 * Up to `limit` proofs (negative cycles). After each proof, one of its edges is
 * removed (the smallest commitment edge id) and the search repeats. The extra
 * proofs are "more conflicts found — others may exist", never "all".
 * @param {string[]} nodes
 * @param {Edge[]} edges
 * @param {number} [limit]
 */
export function findProofs(nodes, edges, limit = 5) {
  /** @type {{edges: Edge[], deficit: number}[]} */
  const proofs = [];
  let remaining = edges;
  for (let i = 0; i < limit; i++) {
    const cycle = findNegativeCycle(nodes, remaining);
    if (!cycle) break;
    proofs.push({ edges: cycle, deficit: -cycleWeight(cycle) });
    const pick = cycle.filter((e) => e.cid).map((e) => e.id).sort()[0] ?? cycle[0].id;
    remaining = remaining.filter((e) => e.id !== pick);
  }
  return proofs;
}

/** Intrinsic edges: everything except domain bounds. @param {Edge[]} edges */
export const intrinsicEdges = (edges) => edges.filter((e) => !isDomainEdge(e));

/**
 * Earliest/latest times, witness and binding-chain predecessors on a FEASIBLE
 * domain-bounded graph.
 * @param {Graph} g
 */
export function schedule(g) {
  const late = shortestPaths(g.nodes, g.edges, Z, false); // l(v) = δ(z, v)
  const early = shortestPaths(g.nodes, g.edges, Z, true); // δ(v, z) ⇒ e(v) = −δ(v, z)
  /** @type {Map<string, number>} */
  const earliest = new Map();
  /** @type {Map<string, number>} */
  const latest = new Map();
  for (const v of g.nodes) {
    earliest.set(v, -(/** @type {number} */ (early.dist.get(v))) || 0);
    latest.set(v, /** @type {number} */ (late.dist.get(v)));
  }
  earliest.set(Z, 0);
  latest.set(Z, 0);
  return { earliest, latest, earlyPred: early.pred, latePred: late.pred };
}

/**
 * The chain of constraints that sets the earliest date of `node`: the
 * shortest-path-tree path from node back to z (edges in original direction).
 * Exact; ties broken by the deterministic edge order.
 * @param {Map<string, Edge>} earlyPred
 * @param {string} node
 * @returns {Edge[]}
 */
export function bindingChain(earlyPred, node) {
  /** @type {Edge[]} */
  const chain = [];
  let v = node;
  const guard = earlyPred.size + 2;
  while (v !== Z && chain.length <= guard) {
    const e = earlyPred.get(v);
    if (!e) break;
    chain.push(e);
    v = e.to;
  }
  return chain;
}

/**
 * @typedef {Object} Verdict
 * @property {'HOLDS'|'IMPOSSIBLE'|'OUT_OF_RANGE'} feasibility
 * @property {{edges: Edge[], deficit:number}[]} proofs
 * @property {string[]} dependsOnUnconfirmed   commitment ids whose readings the verdict relies on
 * @property {{cid:string, code:string, message:string}[]} invalid
 * @property {string[]} missingSources
 * @property {'caller_visible'|'authoritative'} basis
 * @property {Map<string, number>|null} earliest
 * @property {Map<string, number>|null} latest
 * @property {Map<string, Edge>|null} earlyPred
 * @property {{milestone:string, promised:number, earliest:number|null, gap:number|null}|null} promise
 * @property {Edge[]} outOfRange
 */

/**
 * Full analysis of a compiled graph. Uncertainty dimensions are kept
 * independent (A6.3): feasibility, dependsOnUnconfirmed, invalid/missing.
 * @param {Graph} g
 * @param {{missingSources?: string[], basis?: 'caller_visible'|'authoritative'}} [opts]
 * @returns {Verdict}
 */
export function analyze(g, opts = {}) {
  const intrinsic = intrinsicEdges(g.edges);
  const confirmed = intrinsic.filter((e) => e.system !== null || e.status === 'CONFIRMED');
  const unconfirmedIds = intrinsic.filter((e) => e.status === 'UNCONFIRMED').map((e) => /** @type {string} */ (e.cid));

  /** @type {Verdict} */
  const verdict = {
    feasibility: 'HOLDS',
    proofs: [],
    dependsOnUnconfirmed: [],
    invalid: g.invalid,
    missingSources: [...(opts.missingSources ?? [])].sort(),
    basis: opts.basis ?? 'caller_visible',
    earliest: null,
    latest: null,
    earlyPred: null,
    promise: null,
    outOfRange: [],
  };

  // 1. Proof from confirmed commitments only ⇒ IMPOSSIBLE regardless of readings.
  let proofs = findProofs(g.nodes, confirmed);
  if (proofs.length === 0) {
    // 2. Proof that needs unconfirmed readings ⇒ IMPOSSIBLE, conditional on them.
    proofs = findProofs(g.nodes, intrinsic);
    if (proofs.length) {
      const used = new Set();
      for (const p of proofs) for (const e of p.edges) if (e.status === 'UNCONFIRMED') used.add(e.cid);
      verdict.dependsOnUnconfirmed = [...used].sort();
    }
  }
  verdict.promise = promiseGap(g, intrinsic);
  if (proofs.length) {
    verdict.feasibility = 'IMPOSSIBLE';
    verdict.proofs = proofs;
    return verdict;
  }

  // 3. Intrinsically feasible. Domain bounds can still fail (dates pushed outside 2000–2100).
  const domainCycle = findNegativeCycle(g.nodes, g.edges);
  if (domainCycle) {
    verdict.feasibility = 'OUT_OF_RANGE';
    verdict.outOfRange = domainCycle.filter((e) => e.cid);
    return verdict;
  }

  // 4. HOLDS: finite witness, earliest/latest; conditional on any unconfirmed readings.
  const s = schedule(g);
  verdict.earliest = s.earliest;
  verdict.latest = s.latest;
  verdict.earlyPred = s.earlyPred;
  verdict.dependsOnUnconfirmed = [...unconfirmedIds].sort();
  return verdict;
}

/**
 * "Impossible by N days" for a promise milestone (blueprint §4.3): N is
 * defined only when the network WITHOUT the promise edges is feasible.
 * @param {Graph} g
 * @param {Edge[]} intrinsic
 */
export function promiseGap(g, intrinsic) {
  const promiseEdges = intrinsic.filter((e) => e.promise);
  if (promiseEdges.length === 0) return null;
  // The scope promise is the tightest promise deadline on a single milestone.
  const p = [...promiseEdges].sort((a, b) => a.w - b.w || (a.id < b.id ? -1 : 1))[0];
  const milestone = p.to;
  const without = withoutEdges(g, new Set(promiseEdges.filter((e) => e.to === milestone).map((e) => e.id)));
  if (findNegativeCycle(without.nodes, intrinsicEdges(without.edges)) || findNegativeCycle(without.nodes, without.edges)) {
    return { milestone, promised: p.w, earliest: null, gap: null };
  }
  const s = schedule(without);
  const earliest = /** @type {number} */ (s.earliest.get(milestone));
  return { milestone, promised: p.w, earliest, gap: earliest - p.w };
}

/**
 * The witness schedule of the network without the scope promise, used to draw
 * an IMPOSSIBLE scope (bars at their earliest provable dates). Null when the
 * rest is itself infeasible or there is no promise.
 * @param {Graph} g
 */
export function promiseFreeSchedule(g) {
  const intrinsic = intrinsicEdges(g.edges);
  const promiseEdges = intrinsic.filter((e) => e.promise);
  if (promiseEdges.length === 0) return null;
  const without = withoutEdges(g, new Set(promiseEdges.map((e) => e.id)));
  if (findNegativeCycle(without.nodes, without.edges)) return null;
  return schedule(without);
}

/**
 * Feasibility only (fast path used by resolution and the ledger).
 * @param {Graph} g
 * @param {{intrinsicOnly?: boolean}} [opts]
 */
export function isFeasible(g, opts = {}) {
  const edges = opts.intrinsicOnly ? intrinsicEdges(g.edges) : g.edges;
  return findNegativeCycle(g.nodes, edges) === null;
}
