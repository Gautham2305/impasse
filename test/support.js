// Shared in-process wiring for service tests: real services + in-memory store.
import { createMemoryStore } from '../src/store/memory.js';
import { createOracle, staticBackend } from '../src/authz/oracle.js';
import { seedSample, sampleSrc, SAMPLE_PAGE } from '../src/fixtures/seed.js';

export const LEGAL_PAGE = SAMPLE_PAGE;
export const srcFor = sampleSrc;

export function world({ hidden = {}, failFor = new Set(), start = Date.UTC(2026, 11, 15) } = {}) {
  const store = createMemoryStore();
  let t = start;
  const deps = (principal) => ({
    store,
    now: () => (t += 1000),
    oracle: createOracle(staticBackend(hidden, { failFor })),
    sleep: async () => {},
    principal,
  });
  return { store, deps, advance: (ms) => (t += ms), clock: () => t };
}

export async function seedAtlas(w, o = {}) {
  return seedSample(w.deps('app'), o);
}
