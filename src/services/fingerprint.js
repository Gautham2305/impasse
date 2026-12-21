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

const ISSUE_CHUNK = 100;
const PAGE_CHUNK = 20;

/** No permission, not found or not connected: retrying will not help. */
const isAccessError = (/** @type {any} */ e) => e?.code === 'NOT_FOUND' || e?.code === 'FORBIDDEN';

/**
 * A commitment is taken out of force (SOURCE_DELETED) only on positive evidence:
 * its source was read and no longer states it, its page is in the trash, or a
 * delete event named its issue or page. A source that cannot be read (no
 * permission, not found, errors, product not connected) keeps its last recorded
 * value, is marked unavailable and is returned in `unavailable`, so callers fail
 * closed instead of dropping it.
 *
 * @param {{store:any, now:()=>number, sleep?:any, readIssues?:(ids:string[], extra:string[])=>Promise<any[]>, readPages?:(ids:string[])=>Promise<any[]>}} deps
 * @param {string[]} cids  commitments to re-check (their whole sources are re-read)
 * @param {{scope?: any, claim?: import('../store/jobs.js').Claim, deletedAnchors?: string[]}} [o]  with a claim, every batch is fenced and the last one finishes the job
 */
export async function refreshSources(deps, cids, o = {}) {
  const readIssues = deps.readIssues ?? asAppReadIssues;
  const readPages = deps.readPages ?? asAppReadPages;
  const head = await readHead(deps.store);
  const want = new Set(cids);
  const known = head.commitments.filter((c) => want.has(c.id));
  const gone = new Set(o.deletedAnchors ?? []);
  const anchorsOfC = (/** @type {any} */ c) => (c.src ?? '').split(',').filter(Boolean);
  const issueIds = new Set();
  const pageIds = new Set();
  for (const c of known) {
    for (const a of anchorsOfC(c)) {
      if (gone.has(a)) continue;
      if (a.startsWith('i:')) issueIds.add(a.slice(2));
      if (a.startsWith('p:')) pageIds.add(a.slice(2));
    }
  }
  /** @type {any[]} */
  const updates = [];
  /** @type {Set<string>} anchors that could not be read */
  const unread = new Set();
  /** @type {Map<string, string>} */
  let keyToId = new Map();
  if (issueIds.size) {
    const ids = [...issueIds];
    const startFieldId = o.scope?.definition?.startFieldId ?? (await deps.store.get('settings', JIRA_FIELDS))?.startFieldId ?? null;
    const issues = [];
    for (let i = 0; i < ids.length; i += ISSUE_CHUNK) {
      const chunk = ids.slice(i, i + ISSUE_CHUNK);
      try {
        issues.push(...(await readIssues(chunk, startFieldId ? [startFieldId] : [])));
      } catch (err) {
        if (o.claim && !isAccessError(err)) throw err; // a job retries an outage
        for (const id of chunk) unread.add(`i:${id}`);
      }
    }
    const found = new Set(issues.map((i) => String(i.id)));
    for (const id of ids) if (!found.has(id)) unread.add(`i:${id}`);
    const mapped = mapIssues(issues, { startFieldId });
    keyToId = mapped.keyToId;
    for (const u of mapped.updates) {
      if (!want.has(u.cid)) continue;
      if (!startFieldId && u.cid.endsWith(':start')) continue; // field unknown here: never infer a deletion
      if (u.absent && u.unknown) continue; // field not returned at all: keep the recorded value
      updates.push(u.absent ? { cid: u.cid, deleted: true } : { cid: u.cid, value: u.commitment.value, ownerId: u.ownerId, fingerprint: u.fingerprint, sourceVersion: u.sourceVersion });
    }
    // A link that disappeared although both its issues were read → SOURCE_DELETED.
    const linkCids = new Set(mapped.updates.map((u) => u.cid));
    for (const c of known) {
      if (c.id.startsWith('jl:') && !linkCids.has(c.id) && anchorsOfC(c).every((a) => found.has(a.slice(2)))) updates.push({ cid: c.id, deleted: true });
    }
  }
  if (pageIds.size) {
    const ids = [...pageIds];
    const pages = [];
    for (let i = 0; i < ids.length; i += PAGE_CHUNK) {
      pages.push(...(await Promise.all(ids.slice(i, i + PAGE_CHUNK).map((id) => readPages([id]).then((r) => r[0] ?? { id, unread: true }).catch((err) => {
        if (o.claim && !isAccessError(err)) throw err;
        return { id, unread: true };
      })))));
    }
    for (const page of pages) {
      const onPage = known.filter((c) => anchorsOfC(c).includes(`p:${page.id}`));
      if (page.status === 'trashed') {
        for (const c of onPage) updates.push({ cid: c.id, deleted: true });
        continue;
      }
      // An unparsable body says nothing about what the page states.
      if (page.unread || !page.adf) {
        unread.add(`p:${page.id}`);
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
      const reworded = onPage.filter((c) => c.id.startsWith('t:page:') && !present.has(c.id));
      for (const u of readings.updates) {
        const old = reworded.find((c) => c.kind === u.commitment.kind && canonicalize(c.subject) === canonicalize(u.commitment.subject));
        if (!old) continue;
        const existing = head.commitments.find((c) => c.id === u.cid);
        if (!existing) updates.push(u);
        else if (existing.status === 'SOURCE_DELETED') updates.push({ cid: u.cid, value: u.commitment.value, ownerId: u.ownerId, fingerprint: u.fingerprint, contextHash: u.contextHash, sourceVersion: page.version });
      }
    }
  }
  for (const c of known) if (anchorsOfC(c).some((a) => gone.has(a))) updates.push({ cid: c.id, deleted: true });
  // De-duplicate (deleted wins), then record in bounded batches.
  const byCid = new Map();
  for (const u of updates) if (!byCid.has(u.cid) || u.deleted) byCid.set(u.cid, u);
  // Out-of-force commitments never block anything; the rest do while unreadable.
  const unavailable = known
    .filter((c) => c.status !== 'SOURCE_DELETED' && c.status !== 'DISMISSED' && !byCid.get(c.id)?.deleted && anchorsOfC(c).some((a) => unread.has(a)))
    .map((c) => c.id);
  for (const cid of unavailable) byCid.set(cid, { cid, unavailable: true });
  const list = [...byCid.values()];
  let changed = 0;
  for (let i = 0; i < list.length; i += SYNC_BATCH_MAX) {
    const last = i + SYNC_BATCH_MAX >= list.length;
    const r = await applyUpdates(deps, list.slice(i, i + SYNC_BATCH_MAX), o.claim ? { claim: o.claim, final: last } : {});
    changed += (r.result?.changed ?? []).length;
  }
  return { checked: list.length, changed, unavailable, finishedJob: !!o.claim && list.length > 0 };
}
