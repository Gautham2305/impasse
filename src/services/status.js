// @ts-check
/**
 * Read paths (all caller-visible, rule D0): scope listing, scope status with
 * proof / resolutions / canvas data, check-commitment pre-flight, simulate.
 */
import { compile, withRelaxation } from '../domain/compile.js';
import { analyze, bindingChain } from '../domain/solver.js';
import { canvasData } from '../domain/canvas.js';
import { summarize, statement, HOLDS_DISCLAIMER } from '../domain/explain.js';
import { resolutions, optimalityLabel } from '../domain/resolve.js';
import { formatDate, labelDate, D_MIN, D_MAX } from '../domain/dates.js';
import { validateCommitment, InvalidCommitmentError } from '../domain/model.js';
import { affectedGraph } from '../domain/components.js';
import { touchedEvents } from '../domain/ids.js';
import { readHead } from '../store/ledger.js';
import { ImpasseError } from '../store/errors.js';
import { visibleModel, membersOf, withDetails, CALLER_VISIBLE } from './view.js';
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
 * Saved analyses for the home page: the scopes listScopes returns, with the context
 * a viewer can already see. A scope is listed only when the caller can browse every
 * project and view every page in it, so its project keys and page count reveal
 * nothing new. No verdict here: the page asks for each one separately.
 * @param {{store:any, oracle:any}} deps @param {string} principal
 */
export async function analysesOverview(deps, principal) {
  const visible = await listScopes(deps, principal);
  const out = [];
  for (const v of visible) {
    const s = await deps.store.get('scope', v.id);
    out.push({
      id: v.id,
      name: v.name,
      createdAt: typeof v.createdAt === 'number' ? v.createdAt : null,
      projects: [...(s?.definition?.projects ?? [])].slice(0, 12),
      pageCount: (s?.definition?.pages ?? []).length,
      yours: !!s && s.ownerId === principal,
    });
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
  const vm = await visibleModel(deps.oracle, principal, head, { onlyCids: membersOf(scope, head) });
  const model = { events: vm.model.events, commitments: await withDetails(deps.store, vm.model.commitments) };
  const g = compile(model);
  const missing = [
    ...(await visibleInvalid(deps.oracle, principal, scope.invalid ?? [])),
    ...model.commitments.filter((/** @type {any} */ c) => c.unavailable).map((/** @type {any} */ c) => c.source?.ref ?? c.id),
  ];
  const v = analyze(g, { missingSources: missing });
  const summary = summarize(g, v);
  let options = [];
  if (v.feasibility === 'IMPOSSIBLE') {
    const r = resolutions(g);
    options = r.options.map((o) => describeOption(g, o));
  }
  return {
    scope: { id: scope.id, name: scope.name, version: head.version, asOf: scope.definition?.asOf?.date ? scope.definition.asOf : null },
    verdict: summary,
    options,
    canvas: canvasData(g, v),
    model: clientModel(model, principal),
    attention: await visibleAttention(deps.oracle, principal, scope.attention ?? []),
    ...CALLER_VISIBLE,
  };
}

/**
 * The caller-visible model for in-browser what-if solving (rule D0: visible
 * commitments only; source anchors and account ids are not sent). `mine` marks the
 * commitments the caller owns, so the page offers owner actions only on those; the
 * services check ownership again on every action.
 * @param {{events:any[], commitments:any[]}} m @param {string} [principal]
 */
export function clientModel(m, principal) {
  return {
    events: m.events.map((e) => ({ id: e.id, label: e.label, kind: e.kind, task: e.task ?? null, lane: e.lane ?? null })),
    commitments: m.commitments.map((c) => ({
      id: c.id, kind: c.kind, subject: c.subject, value: c.value, strength: c.strength, flex: c.flex, cost: c.cost, status: c.status, promise: c.promise,
      label: c.label, mine: !!principal && c.owner?.accountId === principal, owner: c.owner ? { name: c.owner.name ?? null, team: c.owner.team ?? null } : null,
      source: c.source ? { type: c.source.type, ref: c.source.ref, label: c.source.label } : null,
    })),
  };
}

/**
 * Sources the creator could not parse, named only to callers who can view them.
 * Entries recorded without an anchor are not named.
 * @param {any} oracle @param {string} principal @param {{ref:string, src?:string}[]} invalid
 */
async function visibleInvalid(oracle, principal, invalid) {
  const seen = await oracle.visible(principal, [...new Set(invalid.flatMap((x) => (x.src ? [x.src] : [])))]);
  return invalid.filter((x) => x.src && seen.has(x.src)).map((x) => x.ref);
}

/** Readings that need attention quote page text: only pages the caller can view. */
async function visibleAttention(/** @type {any} */ oracle, /** @type {string} */ principal, /** @type {any[]} */ items) {
  const seen = await oracle.visible(principal, items.map((a) => `p:${a.pageId}`));
  return items.filter((a) => seen.has(`p:${a.pageId}`)).map((a) => ({ cid: a.cid, kind: a.kind, quote: a.quote, flags: a.flags }));
}

/** @param {any} g @param {any} o */
function describeOption(g, o) {
  // The rule itself, not where it came from: "Reading from page text" tells an agent nothing.
  const edges = new Map(g.edges.map((/** @type {any} */ e) => [e.cid, e]));
  const name = (/** @type {string} */ cid) => (edges.has(cid) ? statement(g, edges.get(cid)) : cid);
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
  const { graph: g } = affectedGraph({ events: vm.model.events, commitments: [...vm.model.commitments, c] }, touchedEvents(c));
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
  const vm = await visibleModel(deps.oracle, principal, head, { onlyCids: membersOf(scope, head) });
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

export { HOLDS_DISCLAIMER, anchorsOf, bindingChain, canvasData };
