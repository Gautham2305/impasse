// @ts-check
/**
 * Compile commitments into a Simple Temporal Network (STN).
 *
 * An edge i→j with weight w means  t_j − t_i ≤ w.
 * Node "z" is the origin (t_z = 0); all other nodes are events.
 *
 *   RELEASE    t ≥ D            →  t → z,  −D
 *   DEADLINE   t ≤ D            →  z → t,  +D
 *   DURATION   f − s ≥ d        →  f → s,  −d
 *   PRECEDENCE b ≥ a + ℓ         →  b → a,  −ℓ
 *   MAX_GAP    b − a ≤ g        →  a → b,  +g
 *
 * System edges (never user-editable, labeled in the UI):
 *   implicit   f ≥ s            →  f → s,  0     (one per task)
 *   domain     v ≥ D_MIN        →  v → z,  −D_MIN
 *              v ≤ D_MAX        →  z → v,  +D_MAX
 *
 * Domain edges make every event reachable from and to z, so every event has a
 * finite earliest/latest time and disconnected parts of the network are
 * covered by single-source computations. They are kept OUT of infeasibility
 * proofs: proofs come from the "intrinsic" graph only (blueprint A6.1).
 *
 * A lever relaxation of r days always INCREASES an edge weight by r, whatever
 * the kind (deadline later, release earlier, duration shorter, lag smaller,
 * gap larger). Increasing weights can never create a new negative cycle.
 */
import { D_MIN, D_MAX, formatDate, parseDate } from './dates.js';
import { validateCommitment, ACTIVE_STATUSES } from './model.js';

export const Z = 'z';

/**
 * @typedef {Object} Edge
 * @property {string} id
 * @property {string} from
 * @property {string} to
 * @property {number} w
 * @property {string|null} cid            commitment id (null for system edges)
 * @property {null|'implicit'|'dmin'|'dmax'} system
 * @property {string} [kind]
 * @property {'CONFIRMED'|'UNCONFIRMED'} [status]
 * @property {boolean} negotiable
 * @property {number} flex
 * @property {number} cost
 * @property {boolean} [promise]
 */

/**
 * @typedef {Object} Graph
 * @property {string[]} nodes          sorted, includes "z"
 * @property {Edge[]} edges            sorted by id
 * @property {Map<string, import('./model.js').EventDef>} events
 * @property {Map<string, import('./model.js').Commitment>} commitments  active commitments only
 * @property {{cid:string, code:string, message:string}[]} invalid  excluded commitments
 */

/**
 * @param {{events: import('./model.js').EventDef[], commitments: import('./model.js').Commitment[]}} model
 * @returns {Graph}
 */
export function compile(model) {
  /** @type {Map<string, import('./model.js').EventDef>} */
  const events = new Map();
  for (const ev of model.events) {
    if (!ev || typeof ev.id !== 'string' || ev.id === Z || ev.id.length === 0) continue;
    events.set(ev.id, ev);
  }
  const eventIds = new Set(events.keys());

  /** @type {Edge[]} */
  const edges = [];
  /** @type {Graph['invalid']} */
  const invalid = [];
  const commitments = new Map();
  const seen = new Set();

  for (const c of model.commitments) {
    if (!c || !ACTIVE_STATUSES.has(c.status)) continue; // dismissed / deleted are not part of the network
    if (seen.has(c.id)) {
      invalid.push({ cid: String(c.id), code: 'DUPLICATE_ID', message: 'Duplicate commitment id' });
      continue;
    }
    seen.add(c.id);
    let v;
    try {
      v = validateCommitment(c, eventIds);
    } catch (err) {
      invalid.push({ cid: String(c.id), code: /** @type {any} */ (err).code || 'INVALID', message: /** @type {Error} */ (err).message });
      continue;
    }
    commitments.set(c.id, c);
    const base = {
      id: c.id,
      cid: c.id,
      system: null,
      kind: c.kind,
      status: /** @type {'CONFIRMED'|'UNCONFIRMED'} */ (c.status),
      negotiable: c.strength === 'NEGOTIABLE' && v.flex > 0,
      flex: v.flex,
      cost: v.cost,
      promise: !!c.promise,
    };
    switch (c.kind) {
      case 'RELEASE':
        edges.push({ ...base, from: /** @type {string} */ (c.subject.event), to: Z, w: -v.value });
        break;
      case 'DEADLINE':
        edges.push({ ...base, from: Z, to: /** @type {string} */ (c.subject.event), w: v.value });
        break;
      case 'DURATION':
        edges.push({ ...base, from: `e:${c.subject.task}:f`, to: `e:${c.subject.task}:s`, w: -v.value });
        break;
      case 'PRECEDENCE':
        edges.push({ ...base, from: /** @type {string} */ (c.subject.to), to: /** @type {string} */ (c.subject.from), w: -v.value });
        break;
      case 'MAX_GAP':
        edges.push({ ...base, from: /** @type {string} */ (c.subject.from), to: /** @type {string} */ (c.subject.to), w: v.value });
        break;
    }
  }

  // Implicit "finish is not before start" edge for every task that has both events.
  const tasks = new Set();
  for (const ev of events.values()) if (ev.task) tasks.add(ev.task);
  for (const task of tasks) {
    const s = `e:${task}:s`;
    const f = `e:${task}:f`;
    if (events.has(s) && events.has(f)) {
      edges.push({ id: `sys:impl:${task}`, from: f, to: s, w: 0, cid: null, system: 'implicit', negotiable: false, flex: 0, cost: 1 });
    }
  }

  // Domain bounds for every event.
  for (const id of eventIds) {
    edges.push({ id: `sys:dmin:${id}`, from: id, to: Z, w: -D_MIN, cid: null, system: 'dmin', negotiable: false, flex: 0, cost: 1 });
    edges.push({ id: `sys:dmax:${id}`, from: Z, to: id, w: D_MAX, cid: null, system: 'dmax', negotiable: false, flex: 0, cost: 1 });
  }

  edges.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const nodes = [Z, ...[...eventIds].sort()];
  return { nodes, edges, events, commitments, invalid };
}

/** True for domain-bound system edges. @param {Edge} e */
export const isDomainEdge = (e) => e.system === 'dmin' || e.system === 'dmax';

/**
 * Return a copy of the graph with some edges' weights relaxed.
 * @param {Graph} g
 * @param {Map<string, number>} relax  edge id → days added to the weight (≥ 0)
 * @returns {Graph}
 */
export function withRelaxation(g, relax) {
  return { ...g, edges: g.edges.map((e) => (relax.has(e.id) ? { ...e, w: e.w + /** @type {number} */ (relax.get(e.id)) } : e)) };
}

/**
 * Return a copy of the graph without the given edge ids.
 * @param {Graph} g
 * @param {Set<string>} ids
 * @returns {Graph}
 */
export function withoutEdges(g, ids) {
  return { ...g, edges: g.edges.filter((e) => !ids.has(e.id)) };
}

/**
 * The commitment value after relaxing its edge by `days` (the edge weight grows
 * by `days`; see the kind → edge table above). Used to turn a what-if lever
 * position into a proposal change.
 * @param {{kind:string, value:any}} c
 * @param {number} days
 */
export function relaxedValue(c, days) {
  if (!Number.isSafeInteger(days) || days < 0) throw new RangeError('days must be a non-negative integer');
  switch (c.kind) {
    case 'RELEASE': return formatDate(parseDate(c.value) - days);
    case 'DEADLINE': return formatDate(parseDate(c.value) + days);
    case 'DURATION':
    case 'PRECEDENCE': return Number(c.value) - days;
    case 'MAX_GAP': return Number(c.value) + days;
    default: throw new RangeError(`unknown kind ${c.kind}`);
  }
}
