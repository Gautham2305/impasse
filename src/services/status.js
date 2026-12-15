// @ts-check
/**
 * Read paths (all caller-visible, rule D0): scope listing, scope status with
 * proof / resolutions / canvas data, check-commitment pre-flight, simulate.
 */
import { compile, withRelaxation } from '../domain/compile.js';
import { analyze, bindingChain } from '../domain/solver.js';
import { summarize, HOLDS_DISCLAIMER } from '../domain/explain.js';
import { resolutions, optimalityLabel } from '../domain/resolve.js';
import { formatDate, labelDate, D_MIN, D_MAX } from '../domain/dates.js';
import { validateCommitment, InvalidCommitmentError } from '../domain/model.js';
import { readHead } from '../store/ledger.js';
import { ImpasseError } from '../store/errors.js';
import { visibleModel, CALLER_VISIBLE } from './view.js';
import { SCOPE_INDEX } from './discover.js';
import { anchorsOf } from '../authz/oracle.js';

/** A scope exists for a caller iff they can browse all its projects and view all its pages (A4). */
async function scopeVisible(/** @type {any} */ oracle, /** @type {string} */ principal, /** @type {any} */ scope) {
  const keys = scope.definition?.projects ?? [];
  const pages = (scope.definition?.pages ?? []).map((/** @type {any} */ p) => `p:${p.pageId}`);
  const [proj, seen] = await Promise.all([oracle.projects(principal, keys), oracle.visible(principal, pages)]);
  return keys.every((/** @type {string} */ k) => proj.has(k)) && pages.every((/** @type {string} */ p) => seen.has(p));
}

/** @param {{store:any, oracle:any}} deps @param {string} principal @param {string} scopeId */
export async function loadScope(deps, principal, scopeId) {
  const scope = typeof scopeId === 'string' && scopeId.startsWith('scope:') ? await deps.store.get('scope', scopeId) : undefined;
  if (!scope || !(await scopeVisible(deps.oracle, principal, scope))) throw new ImpasseError('NOT_FOUND', 'Scope not found.');
  return scope;
}

/** @param {{store:any, oracle:any}} deps @param {string} principal */
export async function listScopes(deps, principal) {
  const idx = await deps.store.get('settings', SCOPE_INDEX);
  const out = [];
  for (const id of idx?.ids ?? []) {
    const s = await deps.store.get('scope', id);
    if (s && (await scopeVisible(deps.oracle, principal, s))) out.push({ id: s.id, name: s.name, createdAt: s.createdAt });
  }
  return out;
}

/**
 * The full caller-visible picture of a scope.
 * @param {{store:any, oracle:any}} deps @param {string} principal @param {string} scopeId
 */
export async function scopeStatus(deps, principal, scopeId) {
  const scope = await loadScope(deps, principal, scopeId);
  const head = await readHead(deps.store);
  const vm = await visibleModel(deps.oracle, principal, head, { onlyCids: new Set(scope.members) });
  const g = compile(vm.model);
  const missing = (scope.invalid ?? []).map((/** @type {any} */ x) => x.ref);
  const v = analyze(g, { missingSources: missing });
  const summary = summarize(g, v);
  let options = [];
  if (v.feasibility === 'IMPOSSIBLE') {
    const r = resolutions(g);
    options = r.options.map((o) => describeOption(g, o));
  }
  return {
    scope: { id: scope.id, name: scope.name, version: head.version },
    verdict: summary,
    options,
    canvas: canvasData(g, v),
    attention: await visibleAttention(deps.oracle, principal, scope.attention ?? []),
    ...CALLER_VISIBLE,
  };
}

/** Readings that need attention quote page text: only pages the caller can view. */
async function visibleAttention(/** @type {any} */ oracle, /** @type {string} */ principal, /** @type {any[]} */ items) {
  const seen = await oracle.visible(principal, items.map((a) => `p:${a.pageId}`));
  return items.filter((a) => seen.has(`p:${a.pageId}`)).map((a) => ({ cid: a.cid, kind: a.kind, quote: a.quote, flags: a.flags }));
}

/** @param {any} g @param {any} o */
function describeOption(g, o) {
  const name = (/** @type {string} */ cid) => g.commitments.get(cid)?.source?.label ?? g.commitments.get(cid)?.label ?? cid;
  if (o.type === 'MOVE_PROMISE') return { type: o.type, cid: o.cid, from: labelDate(o.from), to: labelDate(o.to), toDate: formatDate(o.to), days: o.days, withinFlex: o.withinFlex, label: 'Exact — the earliest provable date', verified: o.verified };
  if (o.type === 'SINGLE_LEVER') return { type: o.type, cid: o.cid, what: name(o.cid), requiredDays: o.required, flex: o.flex, sufficient: o.sufficient, label: o.sufficient ? 'Exact — fewest days on this lever' : 'Not enough alone', verified: o.verified };
  return {
    type: o.type,
    feasible: o.feasible,
    verified: o.verified,
    changes: o.changes.map((/** @type {any} */ c) => ({ cid: c.cid, what: name(c.cid), days: c.days })),
    days: o.days,
    cost: o.cost,
    label: o.feasible ? optimalityLabel(o) : 'No combination of declared levers is enough',
  };
}

/** Lanes, bars, milestones and edges for the Proof Canvas (caller-visible). @param {any} g @param {any} v */
export function canvasData(g, v) {
  const ok = v.feasibility === 'HOLDS';
  const tasks = new Map();
  for (const [id, ev] of g.events) {
    const e = /** @type {any} */ (ev);
    const t = ok ? v.earliest.get(id) : null;
    const l = ok ? v.latest.get(id) : null;
    const key = e.task ?? id;
    if (!tasks.has(key)) tasks.set(key, { id: key, lane: e.lane ?? '', label: e.label, kind: e.task ? 'task' : 'milestone', start: null, finish: null, slackDays: null });
    const row = tasks.get(key);
    const free = (/** @type {any} */ x) => (x === null || x === D_MIN || x === D_MAX ? null : formatDate(x));
    if (e.kind === 'start') row.start = free(t);
    if (e.kind === 'finish' || e.kind === 'milestone') {
      row.finish = free(t);
      row.label = e.label;
      if (ok && t !== D_MIN && l !== D_MAX) row.slackDays = l - t;
    }
  }
  const edges = g.edges
    .filter((/** @type {any} */ e) => e.cid)
    .map((/** @type {any} */ e) => ({ cid: e.cid, kind: e.kind, from: e.from, to: e.to, negotiable: e.negotiable, flex: e.flex, status: e.status }));
  return { feasible: ok, rows: [...tasks.values()].sort((a, b) => (a.lane < b.lane ? -1 : a.lane > b.lane ? 1 : a.id < b.id ? -1 : 1)), edges };
}

/**
 * Pre-flight check (MCP/Rovo GET): would this new commitment hold together with
 * what the caller can see? Nothing is recorded.
 * @param {{store:any, oracle:any}} deps @param {string} principal @param {any} candidate
 */
export async function checkCommitment(deps, principal, candidate) {
  const head = await readHead(deps.store);
  const vm = await visibleModel(deps.oracle, principal, head);
  const c = { id: 'a:preflight', status: 'CONFIRMED', strength: 'HARD', ...candidate };
  try {
    validateCommitment(c, new Set(vm.model.events.map((e) => e.id)));
  } catch (err) {
    if (err instanceof InvalidCommitmentError || /** @type {any} */ (err)?.code === 'INVALID_DATE' || /** @type {any} */ (err)?.code === 'INVALID_NUMBER') {
      throw new ImpasseError(/** @type {any} */ (err).code === 'UNKNOWN_EVENT' ? 'NOT_FOUND' : 'INVALID_INPUT', /** @type {any} */ (err).message);
    }
    throw err;
  }
  const g = compile({ events: vm.model.events, commitments: [...vm.model.commitments, c] });
  const v = analyze(g);
  return { ...summarize(g, v), ...CALLER_VISIBLE };
}

/**
 * What-if on the caller-visible graph: lever relaxations in days.
 * @param {{store:any, oracle:any}} deps @param {string} principal @param {string} scopeId @param {Record<string, number>} relax cid → days
 */
export async function simulate(deps, principal, scopeId, relax) {
  const scope = await loadScope(deps, principal, scopeId);
  const head = await readHead(deps.store);
  const vm = await visibleModel(deps.oracle, principal, head, { onlyCids: new Set(scope.members) });
  const g = compile(vm.model);
  const byCid = new Map(g.edges.filter((/** @type {any} */ e) => e.cid).map((/** @type {any} */ e) => [e.cid, e]));
  const m = new Map();
  for (const [cid, days] of Object.entries(relax ?? {})) {
    const e = byCid.get(cid);
    if (!e) throw new ImpasseError('NOT_FOUND', 'Commitment not found.');
    if (!Number.isSafeInteger(days) || days < 0 || days > 365) throw new ImpasseError('INVALID_INPUT', 'Days must be a whole number from 0 to 365.');
    m.set(e.id, days);
  }
  const g2 = withRelaxation(g, m);
  const v = analyze(g2);
  return { ...summarize(g2, v), canvas: canvasData(g2, v), ...CALLER_VISIBLE };
}

export { HOLDS_DISCLAIMER, anchorsOf, bindingChain };
