// @ts-check
/**
 * Re-read current source values AS THE APP and record changes through sync
 * (§5.5 step 2, §9.2, A6.5). Results are never returned to a user directly;
 * they only change the ledger, which every read path filters per caller.
 *
 * One of the three modules allowed to use asApp* adapters (boundary test).
 */
import { asAppReadIssues } from '../adapters/jira.js';
import { asAppReadPages } from '../adapters/confluence.js';
import { mapIssues, mapMacros, mapReadings } from '../domain/sourcemap.js';
import { readHead } from '../store/ledger.js';
import { canonicalize } from '../domain/canonical.js';
import { applyUpdates, SYNC_BATCH_MAX } from './sync.js';

export const JIRA_FIELDS = 'jira-fields';

const MAX_ISSUES = 200;
const MAX_PAGES = 20;

/**
 * @param {{store:any, now:()=>number, sleep?:any, readIssues?:(ids:string[], extra:string[])=>Promise<any[]>, readPages?:(ids:string[])=>Promise<any[]>}} deps
 * @param {string[]} cids  commitments to re-check (their whole sources are re-read)
 * @param {{scope?: any, claim?: import('../store/jobs.js').Claim}} [o]  with a claim, every batch is fenced and the last one finishes the job
 */
export async function refreshSources(deps, cids, o = {}) {
  const readIssues = deps.readIssues ?? asAppReadIssues;
  const readPages = deps.readPages ?? asAppReadPages;
  const head = await readHead(deps.store);
  const want = new Set(cids);
  const known = head.commitments.filter((c) => want.has(c.id));
  const issueIds = new Set();
  const pageIds = new Set();
  for (const c of known) {
    for (const a of (c.src ?? '').split(',')) {
      if (a.startsWith('i:')) issueIds.add(a.slice(2));
      if (a.startsWith('p:')) pageIds.add(a.slice(2));
    }
  }
  /** @type {any[]} */
  const updates = [];
  /** @type {Map<string, string>} */
  let keyToId = new Map();
  if (issueIds.size) {
    const ids = [...issueIds].slice(0, MAX_ISSUES);
    const startFieldId = o.scope?.definition?.startFieldId ?? (await deps.store.get('settings', JIRA_FIELDS))?.startFieldId ?? null;
    const issues = await readIssues(ids, startFieldId ? [startFieldId] : []);
    const found = new Set(issues.map((i) => String(i.id)));
    const mapped = mapIssues(issues, { startFieldId });
    keyToId = mapped.keyToId;
    for (const u of mapped.updates) {
      if (!want.has(u.cid)) continue;
      if (!startFieldId && u.cid.endsWith(':start')) continue; // field unknown here: never infer a deletion
      updates.push(u.absent ? { cid: u.cid, deleted: true } : { cid: u.cid, value: u.commitment.value, ownerId: u.ownerId, fingerprint: u.fingerprint, sourceVersion: u.sourceVersion });
    }
    // Issues that no longer exist (or links that disappeared) → SOURCE_DELETED.
    const linkCids = new Set(mapped.updates.map((u) => u.cid));
    for (const c of known) {
      const anchors = (c.src ?? '').split(',').filter((a) => a.startsWith('i:')).map((a) => a.slice(2));
      if (anchors.some((id) => !found.has(id))) updates.push({ cid: c.id, deleted: true });
      else if (c.id.startsWith('jl:') && !linkCids.has(c.id)) updates.push({ cid: c.id, deleted: true });
    }
  }
  if (pageIds.size) {
    const ids = [...pageIds].slice(0, MAX_PAGES);
    const pages = await Promise.all(ids.map((id) => readPages([id]).then((r) => r[0]).catch((err) => (err?.code === 'NOT_FOUND' ? { id, deleted: true } : null))));
    for (const page of pages) {
      if (!page) continue; // unreadable now: freshness stays UNKNOWN elsewhere; do not guess
      const onPage = known.filter((c) => (c.src ?? '').split(',').includes(`p:${page.id}`));
      if (page.deleted || page.status === 'trashed') {
        for (const c of onPage) updates.push({ cid: c.id, deleted: true });
        continue;
      }
      const macros = mapMacros(page, keyToId);
      // The page's subject issue: from the scope when known, otherwise as recorded on its readings.
      let subjectKey = o.scope?.definition?.pages?.find((/** @type {any} */ p) => p.pageId === page.id)?.subjectKey ?? null;
      if (!subjectKey) {
        for (const c of onPage.filter((x) => x.id.startsWith('t:page:'))) {
          subjectKey = (await deps.store.get('commitment', c.id))?.source?.subjectKey ?? null;
          if (subjectKey) break;
        }
      }
      const readings = mapReadings({ ...page, subjectKey }, keyToId);
      const present = new Map([...macros.updates, ...readings.updates].map((u) => [u.cid, u]));
      for (const c of onPage) {
        const u = present.get(c.id);
        if (!u) updates.push({ cid: c.id, deleted: true }); // macro removed or quote gone
        else updates.push({ cid: c.id, value: u.commitment.value, ownerId: u.ownerId, fingerprint: u.fingerprint, contextHash: u.contextHash, sourceVersion: page.version });
      }
      // A reworded sentence gets a new id. When a reading disappears and the page now states
      // one of the same kind about the same events, record it (unconfirmed) as its replacement,
      // so a changed rule never just drops out of the network.
      const gone = onPage.filter((c) => c.id.startsWith('t:page:') && !present.has(c.id));
      for (const u of readings.updates) {
        const old = gone.find((c) => c.kind === u.commitment.kind && canonicalize(c.subject) === canonicalize(u.commitment.subject));
        if (!old) continue;
        const existing = head.commitments.find((c) => c.id === u.cid);
        if (!existing) updates.push(u);
        else if (existing.status === 'SOURCE_DELETED') updates.push({ cid: u.cid, value: u.commitment.value, ownerId: u.ownerId, fingerprint: u.fingerprint, contextHash: u.contextHash, sourceVersion: page.version });
      }
    }
  }
  // De-duplicate (deleted wins), then record in bounded batches.
  const byCid = new Map();
  for (const u of updates) if (!byCid.has(u.cid) || u.deleted) byCid.set(u.cid, u);
  const list = [...byCid.values()];
  let changed = 0;
  for (let i = 0; i < list.length; i += SYNC_BATCH_MAX) {
    const last = i + SYNC_BATCH_MAX >= list.length;
    const r = await applyUpdates(deps, list.slice(i, i + SYNC_BATCH_MAX), o.claim ? { claim: o.claim, final: last } : {});
    changed += (r.result?.changed ?? []).length;
  }
  return { checked: list.length, changed, finishedJob: !!o.claim && list.length > 0 };
}
