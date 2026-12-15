// @ts-check
/**
 * Independent verifier. Shares no code with the solver beyond the edge shape.
 *
 * Certificates validate themselves:
 *  - a witness (assignment of days to events) proves feasibility when every
 *    edge t_to − t_from ≤ w holds;
 *  - a negative cycle proves infeasibility when its edges exist in the graph
 *    with the stated weights, chain head to tail, close, and sum below zero.
 * Floyd–Warshall is an independent cross-check (tests, and receipt issuance
 * for |V| ≤ 400).
 */

/** @typedef {import('./compile.js').Edge} Edge */

/**
 * @param {Edge[]} edges        every edge of the graph (including system edges)
 * @param {Map<string, number>} t  witness; "z" must be 0
 * @returns {{ok: boolean, violations: string[]}}
 */
export function verifyWitness(edges, t) {
  const violations = [];
  if ((t.get('z') ?? 0) !== 0) violations.push('origin z must be 0');
  for (const e of edges) {
    const a = t.get(e.from);
    const b = t.get(e.to);
    if (a === undefined || b === undefined || !Number.isFinite(a) || !Number.isFinite(b)) {
      violations.push(`${e.id}: missing time`);
      continue;
    }
    if (b - a > e.w) violations.push(`${e.id}: ${b} - ${a} > ${e.w}`);
  }
  return { ok: violations.length === 0, violations };
}

/**
 * @param {Edge[]} graphEdges
 * @param {{id:string, from:string, to:string, w:number}[]} cycle
 * @param {number} claimedDeficit
 * @returns {{ok: boolean, reason?: string}}
 */
export function verifyCycle(graphEdges, cycle, claimedDeficit) {
  if (!Array.isArray(cycle) || cycle.length === 0) return { ok: false, reason: 'empty cycle' };
  const byId = new Map(graphEdges.map((e) => [e.id, e]));
  let sum = 0;
  const seen = new Set();
  for (let i = 0; i < cycle.length; i++) {
    const c = cycle[i];
    const g = byId.get(c.id);
    if (!g) return { ok: false, reason: `edge ${c.id} not in graph` };
    if (g.from !== c.from || g.to !== c.to || g.w !== c.w) return { ok: false, reason: `edge ${c.id} differs from graph` };
    if (g.system === 'dmin' || g.system === 'dmax') return { ok: false, reason: `edge ${c.id} is a domain bound` };
    if (seen.has(c.id)) return { ok: false, reason: `edge ${c.id} repeated` };
    seen.add(c.id);
    const next = cycle[(i + 1) % cycle.length];
    if (c.to !== next.from) return { ok: false, reason: `edge ${c.id} does not chain to ${next.id}` };
    sum += c.w;
  }
  if (!(sum < 0)) return { ok: false, reason: `cycle weight ${sum} is not negative` };
  if (-sum !== claimedDeficit) return { ok: false, reason: `deficit ${-sum} != claimed ${claimedDeficit}` };
  return { ok: true };
}

/**
 * Floyd–Warshall all-pairs shortest paths.
 * @param {string[]} nodes
 * @param {Edge[]} edges
 * @returns {{feasible: boolean, dist: (i:string, j:string) => number}}
 */
export function floydWarshall(nodes, edges) {
  const idx = new Map(nodes.map((n, i) => [n, i]));
  for (const e of edges) {
    if (!idx.has(e.from)) idx.set(e.from, idx.size);
    if (!idx.has(e.to)) idx.set(e.to, idx.size);
  }
  const n = idx.size;
  const d = new Float64Array(n * n).fill(Infinity);
  for (let i = 0; i < n; i++) d[i * n + i] = 0;
  for (const e of edges) {
    const i = /** @type {number} */ (idx.get(e.from));
    const j = /** @type {number} */ (idx.get(e.to));
    if (e.w < d[i * n + j]) d[i * n + j] = e.w;
  }
  for (let k = 0; k < n; k++) {
    for (let i = 0; i < n; i++) {
      const dik = d[i * n + k];
      if (dik === Infinity) continue;
      for (let j = 0; j < n; j++) {
        const cand = dik + d[k * n + j];
        if (cand < d[i * n + j]) d[i * n + j] = cand;
      }
    }
  }
  let feasible = true;
  for (let i = 0; i < n; i++) if (d[i * n + i] < 0) feasible = false;
  return {
    feasible,
    dist: (a, b) => {
      const i = idx.get(a);
      const j = idx.get(b);
      return i === undefined || j === undefined ? Infinity : d[i * n + j];
    },
  };
}
