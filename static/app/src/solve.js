// Live what-if in the browser, on the caller-visible model only (rule D0).
import { compile, withRelaxation, relaxedValue } from '../../../src/domain/compile.js';
import { analyze } from '../../../src/domain/solver.js';
import { summarize, statement } from '../../../src/domain/explain.js';
import { canvasData } from '../../../src/domain/canvas.js';
import { parseDate, labelDate } from '../../../src/domain/dates.js';
import { valueText } from './model.js';

export { parseDate, labelDate, relaxedValue };

export function compileModel(model) {
  return compile(model);
}

/** @param {any} g compiled graph @param {Record<string, number>} relax cid → days */
export function solve(g, relax) {
  const t0 = performance.now();
  const m = new Map();
  for (const [cid, d] of Object.entries(relax)) if (d) m.set(cid, d);
  const g2 = m.size ? withRelaxation(g, m) : g;
  const v = analyze(g2);
  const out = /** @type {any} */ ({ ...summarize(g2, v), canvas: canvasData(g2, v) });
  out.ms = performance.now() - t0;
  return out;
}

/** Negotiable levers the caller can see, with a plain-language statement. */
export function leversOf(g) {
  return g.edges
    .filter((e) => e.cid && e.negotiable)
    .map((e) => ({ cid: e.cid, flex: e.flex, cost: e.cost ?? 1, kind: e.kind, text: statement(g, e), source: g.commitments.get(e.cid)?.source?.label ?? null }))
    .sort((a, b) => (a.text < b.text ? -1 : 1));
}

/** Plain-language statement of one commitment, falling back to its label. @param {any} g @param {any} c */
export function describeCommitment(g, c) {
  const e = g.edges.find((x) => x.cid === c.id);
  return e ? statement(g, e) : c.label ?? c.source?.label ?? c.id;
}

/**
 * The rows of a commitments table. While a simulation is on, `simulated` holds the value
 * the solver actually used for that commitment (null when it is unchanged), so the table
 * can never claim a result while showing only the recorded constraints.
 * @param {any} g compiled recorded graph @param {any[]} commitments @param {Record<string, number>} [relax] cid → days
 */
export function commitmentRows(g, commitments, relax = {}) {
  const m = new Map(Object.entries(relax).filter(([, d]) => d > 0));
  const g2 = m.size ? withRelaxation(g, m) : g;
  return commitments.map((c) => {
    const d = m.get(c.id) ?? 0;
    const now = valueText(c.kind, c.value);
    return {
      id: c.id, kind: c.kind, promise: !!c.promise, status: c.status,
      text: describeCommitment(g, c),
      value: now,
      simulated: d > 0 ? { value: valueText(c.kind, relaxedValue(c, d)), text: describeCommitment(g2, c), days: d } : null,
      source: c.source?.label ?? null, sourceType: c.source?.type ?? null,
      owner: c.owner?.team ?? c.owner?.name ?? null,
      flex: c.strength === 'NEGOTIABLE' ? c.flex ?? 0 : null,
    };
  });
}
