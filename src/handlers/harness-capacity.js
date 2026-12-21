// @ts-check
/**
 * Development-only capacity timing (2026-12-21). Fills an IN-MEMORY ledger with
 * generated 200-issue scopes, one per person, until the site refuses, and times
 * each scope creation and a full read-and-solve of the head on Forge's own CPU.
 * No storage, no product API: nothing is written and nothing is billed. Store I/O
 * is not included; it adds one transaction per 17 commitments.
 */
import { performance } from 'node:perf_hooks';
import { createMemoryStore } from '../store/memory.js';
import { createScope } from '../services/discover.js';
import { readHead } from '../store/ledger.js';
import { compile } from '../domain/compile.js';
import { analyze } from '../domain/solver.js';
import { generate } from '../../test/generalization/generate.js';

/** @param {(o:any)=>void} out @param {string} run @param {number} [maxScopes] */
export async function capacityTiming(out, run, maxScopes = 16) {
  const store = createMemoryStore();
  let t = Date.UTC(2026, 11, 21, 13);
  for (let i = 0; i < maxScopes; i++) {
    const ds = generate({ name: 'cap', items: 200, projects: 4, seed: 7000 + i, promise: 'slack' });
    for (const x of ds.issues) x.fields.status = { name: 'To Do', statusCategory: { key: 'new' } };
    const deps = { store, now: () => (t += 1000), sleep: async () => {}, jira: { asUserSearch: async (/** @type {string} */ _q, /** @type {string[]} */ _f, /** @type {number|undefined} */ max) => ds.issues.slice(0, max), asUserDateFields: async () => [{ id: ds.startFieldId, name: 'Start date' }] }, confluence: { asUserReadPages: async () => [] } };
    const t0 = performance.now();
    let res;
    try {
      res = await createScope(deps, `person${i}`, { name: `cap ${i}`, jql: 'x' });
    } catch (e) {
      out({ check: 'live_capacity_timing_step', run, scope: i, refused: /** @type {any} */ (e)?.code ?? 'ERROR', ms: Math.round(performance.now() - t0), message: String(/** @type {any} */ (e)?.message ?? '').slice(0, 120) });
      break;
    }
    const createMs = Math.round(performance.now() - t0);
    const t1 = performance.now();
    const head = await readHead(store);
    const r = analyze(compile({ events: head.events, commitments: head.commitments }));
    out({ check: 'live_capacity_timing_step', run, scope: i, issues: 200 * (i + 1), commitments: head.commitments.length, usedPct: res.counts.capacityAfterPct, createMs, readSolveMs: Math.round(performance.now() - t1), feasibility: r.feasibility, heapMB: Math.round(process.memoryUsage().heapUsed / 1e6) });
  }
}
