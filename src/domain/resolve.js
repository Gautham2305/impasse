// @ts-check
/**
 * Resolution options ("ways to make it hold"), blueprint §4.6 + A6.2.
 *
 * R1 move the promise  — exact: earliest date of the milestone without the promise edge.
 * R2 single lever      — exact: r* = max(0, −(w + δ_{G−e}(j,i))).
 * R3 combined levers   — greedy (cheapest lever on the current cycle first),
 *                        always re-verified. Optimality is claimed only with a
 *                        lower-bound certificate: every negative cycle C_k found
 *                        must be covered, so LB = max_k cover(C_k). If the greedy
 *                        result equals LB it is proven optimal.
 *
 * Relaxing a lever increases an edge weight, which can never create a new
 * negative cycle, so the greedy loop terminates.
 */
import { withRelaxation, withoutEdges } from './compile.js';
import { findNegativeCycle, intrinsicEdges, shortestPaths, schedule, promiseGap, cycleWeight } from './solver.js';
import { verifyWitness } from './verifier.js';

/** @typedef {import('./compile.js').Graph} Graph */
/** @typedef {import('./compile.js').Edge} Edge */

/**
 * Verify that a relaxed graph is feasible, with an independently checked witness.
 * @param {Graph} g
 * @returns {{ok: boolean, reason?: string}}
 */
export function verifyFeasible(g) {
  if (findNegativeCycle(g.nodes, intrinsicEdges(g.edges))) return { ok: false, reason: 'INTRINSIC_CONFLICT' };
  if (findNegativeCycle(g.nodes, g.edges)) return { ok: false, reason: 'OUT_OF_RANGE' };
  const s = schedule(g);
  const check = verifyWitness(g.edges, s.earliest);
  return check.ok ? { ok: true } : { ok: false, reason: 'WITNESS_FAILED' };
}

/**
 * R1: move the promise to the earliest provable date.
 * @param {Graph} g
 */
export function movePromise(g) {
  const pg = promiseGap(g, intrinsicEdges(g.edges));
  if (!pg || pg.earliest === null || pg.gap === null || pg.gap <= 0) return null;
  const edge = g.edges.filter((e) => e.promise && e.to === pg.milestone).sort((a, b) => a.w - b.w)[0];
  const relaxed = withRelaxation(g, new Map(g.edges.filter((e) => e.promise && e.to === pg.milestone).map((e) => [e.id, pg.earliest - e.w])));
  const verified = verifyFeasible(relaxed);
  return {
    type: 'MOVE_PROMISE',
    milestone: pg.milestone,
    edgeId: edge.id,
    cid: edge.cid,
    from: pg.promised,
    to: pg.earliest,
    days: pg.gap,
    withinFlex: edge.negotiable && pg.gap <= edge.flex,
    hard: !edge.negotiable,
    exact: true,
    verified: verified.ok,
  };
}

/**
 * R2: exact minimum relaxation of one lever, used alone.
 * @param {Graph} g
 * @param {Edge} e
 */
export function singleLever(g, e) {
  const rest = withoutEdges(g, new Set([e.id]));
  const restIntrinsic = intrinsicEdges(rest.edges);
  if (findNegativeCycle(rest.nodes, restIntrinsic)) {
    return { type: 'SINGLE_LEVER', edgeId: e.id, cid: e.cid, required: null, flex: e.flex, sufficient: false, reason: 'OTHER_CONFLICT' };
  }
  // δ_{G−e}(j, i): shortest path from e.to back to e.from without e.
  const { dist } = shortestPaths(rest.nodes, restIntrinsic, e.to, false);
  const back = dist.get(e.from) ?? Infinity;
  const required = back === Infinity ? 0 : Math.max(0, -(e.w + back));
  const sufficient = required <= e.flex;
  let verified = false;
  if (sufficient) verified = verifyFeasible(withRelaxation(g, new Map([[e.id, required]]))).ok;
  return { type: 'SINGLE_LEVER', edgeId: e.id, cid: e.cid, required, flex: e.flex, sufficient, verified, exact: true };
}

/**
 * Exact minimum cost to cover a deficit with the given levers, one covering
 * constraint (fractional knapsack; integral because data are integers).
 * @param {number} deficit
 * @param {{cost:number, flex:number}[]} levers
 * @returns {number|null} null when the levers cannot cover the deficit
 */
export function coverCost(deficit, levers) {
  let need = deficit;
  let cost = 0;
  for (const l of [...levers].sort((a, b) => a.cost - b.cost)) {
    if (need <= 0) break;
    const r = Math.min(need, l.flex);
    cost += r * l.cost;
    need -= r;
  }
  return need > 0 ? null : cost;
}

/**
 * R3: greedy combination of levers with a lower-bound optimality certificate.
 * @param {Graph} g
 * @param {{maxIterations?: number}} [opts]
 */
export function combinedLevers(g, opts = {}) {
  const original = new Map(g.edges.map((e) => [e.id, e]));
  /** @type {Map<string, number>} */
  const relax = new Map();
  /** @type {Edge[][]} */
  const cycles = [];
  let cost = 0;
  let days = 0;
  const maxIterations = opts.maxIterations ?? 2000;
  for (let i = 0; i < maxIterations; i++) {
    const cur = withRelaxation(g, relax);
    const cycle = findNegativeCycle(cur.nodes, intrinsicEdges(cur.edges));
    if (!cycle) break;
    cycles.push(cycle.map((e) => /** @type {Edge} */ (original.get(e.id))));
    const deficit = -cycleWeight(cycle);
    const candidates = cycle
      .filter((e) => e.negotiable && e.flex - (relax.get(e.id) ?? 0) > 0)
      .sort((a, b) => a.cost - b.cost || (a.id < b.id ? -1 : 1));
    if (candidates.length === 0) return { type: 'COMBINED', feasible: false, reason: 'INSUFFICIENT_FLEX', changes: [], cost, days };
    const pick = candidates[0];
    const r = Math.min(deficit, pick.flex - (relax.get(pick.id) ?? 0));
    relax.set(pick.id, (relax.get(pick.id) ?? 0) + r);
    cost += r * pick.cost;
    days += r;
  }
  if (cycles.length === 0) return null; // nothing to resolve

  const final = withRelaxation(g, relax);
  const verified = verifyFeasible(final);
  if (!verified.ok) return { type: 'COMBINED', feasible: false, reason: verified.reason, changes: [], cost, days };

  // Lower bounds over every cycle found (original weights).
  let lbCost = 0;
  let lbDays = 0;
  for (const cyc of cycles) {
    const deficit0 = -cycleWeight(cyc);
    const levers = cyc.filter((e) => e.negotiable).map((e) => ({ cost: e.cost, flex: e.flex }));
    const cc = coverCost(deficit0, levers);
    if (cc !== null) lbCost = Math.max(lbCost, cc);
    lbDays = Math.max(lbDays, deficit0);
  }
  const changes = [...relax.entries()]
    .filter(([, r]) => r > 0)
    .map(([id, r]) => ({ edgeId: id, cid: /** @type {Edge} */ (original.get(id)).cid, days: r, cost: r * /** @type {Edge} */ (original.get(id)).cost }))
    .sort((a, b) => (a.edgeId < b.edgeId ? -1 : 1));
  const unitCosts = changes.every((c) => /** @type {Edge} */ (original.get(c.edgeId)).cost === 1) &&
    cycles.every((cyc) => cyc.filter((e) => e.negotiable).every((e) => e.cost === 1));
  return {
    type: 'COMBINED',
    feasible: true,
    verified: true,
    changes,
    cost,
    days,
    lowerBoundCost: lbCost,
    lowerBoundDays: lbDays,
    provenCost: cost === lbCost,
    provenDays: days === lbDays,
    unitCosts,
  };
}

/**
 * All resolution options for a graph, ranked: exact promise move, sufficient
 * single levers (fewest days first), then the combination.
 * @param {Graph} g
 */
export function resolutions(g) {
  const intrinsic = intrinsicEdges(g.edges);
  const cycle = findNegativeCycle(g.nodes, intrinsic);
  if (!cycle) return { needed: false, options: [] };
  const options = [];
  const mp = movePromise(g);
  if (mp) options.push(mp);
  // Levers that appear on any proof are candidates for single-lever options.
  const leverIds = new Set();
  let remaining = intrinsic;
  for (let i = 0; i < 5; i++) {
    const c = findNegativeCycle(g.nodes, remaining);
    if (!c) break;
    for (const e of c) if (e.negotiable && !e.promise) leverIds.add(e.id);
    const pick = c.filter((e) => e.cid).map((e) => e.id).sort()[0] ?? c[0].id;
    remaining = remaining.filter((e) => e.id !== pick);
  }
  const singles = [...leverIds].sort().map((id) => singleLever(g, /** @type {Edge} */ (g.edges.find((e) => e.id === id))));
  singles.sort((a, b) => Number(b.sufficient) - Number(a.sufficient) || (a.required ?? 1e9) - (b.required ?? 1e9) || (a.edgeId < b.edgeId ? -1 : 1));
  options.push(...singles);
  const combo = combinedLevers(withoutPromiseLevers(g));
  if (combo) options.push(combo);
  return { needed: true, options };
}

/**
 * The combination keeps the promise fixed (moving the promise is option R1).
 * @param {Graph} g
 */
function withoutPromiseLevers(g) {
  return { ...g, edges: g.edges.map((e) => (e.promise ? { ...e, negotiable: false, flex: 0 } : e)) };
}

/**
 * Accurate optimality label (A6.2).
 * @param {{provenCost?: boolean, provenDays?: boolean, unitCosts?: boolean}} combo
 */
export function optimalityLabel(combo) {
  if (combo.provenDays && (combo.unitCosts || combo.provenCost)) {
    return combo.unitCosts ? 'Fewest negotiated days — proven' : 'Fewest negotiated days and lowest weighted cost — proven';
  }
  if (combo.provenDays) return 'Fewest negotiated days — proven';
  if (combo.provenCost) return 'Lowest weighted negotiation cost — proven';
  return 'Verified to hold';
}
