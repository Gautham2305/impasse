// @ts-check
/**
 * Proof Canvas data (pure; also bundled into the browser for live what-if).
 */
import { promiseFreeSchedule } from './solver.js';
import { formatDate, D_MIN, D_MAX } from './dates.js';

/** Lanes, bars, milestones and edges for the Proof Canvas (caller-visible). @param {any} g @param {any} v */
export function canvasData(g, v) {
  const ok = v.feasibility === 'HOLDS';
  // IMPOSSIBLE: draw the schedule without the promise, so the gap is visible.
  const alt = ok ? null : promiseFreeSchedule(g);
  const sched = ok ? { earliest: v.earliest, latest: v.latest } : alt;
  const tasks = new Map();
  for (const [id, ev] of g.events) {
    const e = /** @type {any} */ (ev);
    const t = sched ? sched.earliest.get(id) ?? null : null;
    const l = sched ? sched.latest.get(id) ?? null : null;
    const key = e.task ?? id;
    if (!tasks.has(key)) tasks.set(key, { id: key, lane: e.lane ?? '', label: e.label, kind: e.task ? 'task' : 'milestone', start: null, finish: null, slackDays: null });
    const row = tasks.get(key);
    const free = (/** @type {any} */ x) => (x === null || x === D_MIN || x === D_MAX ? null : formatDate(x));
    if (e.kind === 'start') row.start = free(t);
    if (e.kind === 'finish' || e.kind === 'milestone') {
      row.finish = free(t);
      row.label = e.label;
      if (ok && t !== null && l !== null && t !== D_MIN && l !== D_MAX) row.slackDays = l - t; // slack only for a witness
    }
  }
  const edges = g.edges
    .filter((/** @type {any} */ e) => e.cid)
    .map((/** @type {any} */ e) => ({ cid: e.cid, kind: e.kind, from: e.from, to: e.to, negotiable: e.negotiable, flex: e.flex, status: e.status }));
  // The site's ledger is shared: draw only work this analysis has a commitment about.
  const involved = new Set(edges.flatMap((/** @type {any} */ e) => [e.from, e.to]).map((/** @type {string} */ id) => g.events.get(id)?.task ?? id));
  const p = v.promise;
  return {
    feasible: ok,
    schedule: ok ? 'witness' : alt ? 'without_promise' : 'none',
    promise: p ? { milestone: p.milestone, promised: formatDate(p.promised), earliest: p.earliest === null ? null : formatDate(p.earliest), gapDays: p.gap } : null,
    rows: [...tasks.values()].filter((r) => involved.has(r.id)).sort((a, b) => (a.lane < b.lane ? -1 : a.lane > b.lane ? 1 : a.id < b.id ? -1 : 1)), edges };
}
