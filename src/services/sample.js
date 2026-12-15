// @ts-check
/**
 * "Explore a sample": the Atlas launch evaluated in an in-memory ledger for
 * this request only. Nothing is read from or written to the site. Badged Sample.
 */
import { createMemoryStore } from '../store/memory.js';
import { createOracle, staticBackend } from '../authz/oracle.js';
import { seedSample, SAMPLE_SCOPE } from '../fixtures/seed.js';
import { scopeStatus, simulate } from './status.js';
import { ATLAS_ISSUES } from '../fixtures/atlas.js';

const VIEWER = 'sample-viewer';

async function sampleDeps() {
  const store = createMemoryStore();
  let t = Date.UTC(2026, 11, 15);
  const deps = { store, now: () => (t += 1000), sleep: async () => {}, oracle: createOracle(staticBackend({})) };
  await seedSample(deps);
  return deps;
}

export async function sampleStatus() {
  const deps = await sampleDeps();
  return { sample: true, issues: ATLAS_ISSUES, ...(await scopeStatus(deps, VIEWER, SAMPLE_SCOPE)) };
}

/** @param {Record<string, number>} relax */
export async function sampleSimulate(relax) {
  const deps = await sampleDeps();
  return { sample: true, ...(await simulate(deps, VIEWER, SAMPLE_SCOPE, relax)) };
}
