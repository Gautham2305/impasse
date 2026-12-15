// Shared test helpers: seeded PRNG and random graph/model generators.
import { D_MIN, D_MAX } from '../src/domain/dates.js';

/** Deterministic PRNG (mulberry32). */
export function rng(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (lo, hi) => lo + Math.floor(next() * (hi - lo + 1)),
    pick: (arr) => arr[Math.floor(next() * arr.length)],
    chance: (p) => next() < p,
  };
}

/**
 * Raw graph (already "compiled") with nodes z, v0..v{n-1}, random edges with
 * weights in [lo, hi], optional domain edges. Edge ids are zero-padded so the
 * sorted order is deterministic.
 */
export function randomGraph(r, { n, m, lo, hi, domain = false, anchors = 0, levers = 0, flexMax = 5 }) {
  const events = new Map();
  const nodes = ['z'];
  for (let i = 0; i < n; i++) {
    const id = `v${String(i).padStart(3, '0')}`;
    nodes.push(id);
    events.set(id, { id, label: id, kind: 'milestone' });
  }
  const edges = [];
  let k = 0;
  const pad = () => String(k++).padStart(5, '0');
  for (let i = 0; i < m; i++) {
    const from = nodes[r.int(1, n)];
    const to = nodes[r.int(1, n)];
    edges.push({ id: `c${pad()}`, from, to, w: r.int(lo, hi), cid: `c${k}`, system: null, kind: 'PRECEDENCE', status: 'CONFIRMED', negotiable: false, flex: 0, cost: 1 });
  }
  // Anchors: release/deadline-like edges against z around a base date.
  const base = 20000;
  for (let i = 0; i < anchors; i++) {
    const v = nodes[r.int(1, n)];
    if (r.chance(0.5)) edges.push({ id: `c${pad()}`, from: v, to: 'z', w: -(base + r.int(-10, 10)), cid: `a${k}`, system: null, kind: 'RELEASE', status: 'CONFIRMED', negotiable: false, flex: 0, cost: 1 });
    else edges.push({ id: `c${pad()}`, from: 'z', to: v, w: base + r.int(-10, 10), cid: `a${k}`, system: null, kind: 'DEADLINE', status: 'CONFIRMED', negotiable: false, flex: 0, cost: 1 });
  }
  for (let i = 0; i < Math.min(levers, edges.length); i++) {
    const e = edges[r.int(0, edges.length - 1)];
    e.negotiable = true;
    e.flex = r.int(1, flexMax);
    e.cost = r.int(1, 3);
  }
  if (domain) {
    for (const v of nodes.slice(1)) {
      edges.push({ id: `sys:dmin:${v}`, from: v, to: 'z', w: -D_MIN, cid: null, system: 'dmin', negotiable: false, flex: 0, cost: 1 });
      edges.push({ id: `sys:dmax:${v}`, from: 'z', to: v, w: D_MAX, cid: null, system: 'dmax', negotiable: false, flex: 0, cost: 1 });
    }
  }
  edges.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return { nodes, edges, events, commitments: new Map(), invalid: [] };
}

/** Exhaustive feasibility over integer assignments with z = 0 and |t| ≤ bound. */
export function bruteFeasible(nodes, edges, bound) {
  const vars = nodes.filter((x) => x !== 'z');
  const idx = new Map(vars.map((v, i) => [v, i]));
  const vals = new Array(vars.length).fill(-bound);
  const get = (x) => (x === 'z' ? 0 : vals[idx.get(x)]);
  const ok = () => edges.every((e) => get(e.to) - get(e.from) <= e.w);
  if (vars.length === 0) return ok();
  for (;;) {
    if (ok()) return true;
    let i = 0;
    while (i < vals.length) {
      if (vals[i] < bound) { vals[i]++; break; }
      vals[i] = -bound;
      i++;
    }
    if (i === vals.length) return false;
  }
}
