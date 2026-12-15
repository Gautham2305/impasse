// Shared in-process wiring for service tests: real services + in-memory store.
import { createMemoryStore } from '../src/store/memory.js';
import { createOracle, staticBackend } from '../src/authz/oracle.js';
import { applyUpdates } from '../src/services/sync.js';
import { atlasModel } from '../src/fixtures/atlas.js';
import { touchedEvents } from '../src/domain/ids.js';

export const LEGAL_PAGE = '9001';

export function srcFor(c) {
  const tasks = [...new Set(touchedEvents(c).map((e) => e.split(':')[1]))].sort();
  const anchors = tasks.map((t) => `i:${t}`);
  if (c.source?.type === 'confluence-macro') anchors.unshift(`p:${LEGAL_PAGE}`);
  return anchors.join(',');
}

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

export async function seedAtlas(w, { mutateModel } = {}) {
  const m = atlasModel();
  if (mutateModel) mutateModel(m);
  const d = w.deps('app');
  const updates = m.commitments.map((c, i) => ({
    cid: c.id,
    commitment: { ...c, src: srcFor(c) },
    fingerprint: `fp:${c.id}:1`,
    sourceVersion: 1,
    event: i === 0 ? m.events : [],
  }));
  await applyUpdates(d, updates);
  await w.store.transact([{ op: 'set', entity: 'scope', key: 'scope:atlas', value: { id: 'scope:atlas', rev: 1, ownerId: 'sample-sales', name: 'Atlas launch', members: m.commitments.map((c) => c.id), lastReceiptHash: null } }]);
  return m;
}
