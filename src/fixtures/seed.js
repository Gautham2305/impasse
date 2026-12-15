// @ts-check
/** Seed the Atlas sample into a store through the normal sync path. */
import { applyUpdates } from '../services/sync.js';
import { atlasModel } from './atlas.js';
import { touchedEvents } from '../domain/ids.js';

export const SAMPLE_PAGE = '9001';
export const SAMPLE_SCOPE = 'scope:atlas';

/** @param {any} c */
export function sampleSrc(c) {
  const tasks = [...new Set(touchedEvents(c).map((e) => e.split(':')[1]))].sort();
  const anchors = tasks.map((t) => `i:${t}`);
  if (c.source?.type === 'confluence-macro') anchors.unshift(`p:${SAMPLE_PAGE}`);
  return anchors.join(',');
}

/** @param {{store:any, now:()=>number, sleep?:any}} deps @param {{mutateModel?: (m:any)=>void}} [o] */
export async function seedSample(deps, { mutateModel } = {}) {
  const m = atlasModel();
  if (mutateModel) mutateModel(m);
  const updates = m.commitments.map((c, i) => ({
    cid: c.id,
    commitment: { ...c, src: sampleSrc(c) },
    fingerprint: `fp:${c.id}:1`,
    sourceVersion: 1,
    event: i === 0 ? m.events : [],
  }));
  for (let i = 0; i < updates.length; i += 17) await applyUpdates(deps, updates.slice(i, i + 17));
  await deps.store.transact([{ op: 'set', entity: 'scope', key: SAMPLE_SCOPE, value: { id: SAMPLE_SCOPE, rev: 1, ownerId: 'sample-sales', name: 'Atlas launch', members: m.commitments.map((c) => c.id), definition: { projects: [], pages: [] }, lastReceiptHash: null } }]);
  return m;
}
