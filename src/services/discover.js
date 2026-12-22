// @ts-check
/**
 * Discovery (blueprint §3, §2.2). Runs AS THE USER: a new scope contains only
 * what its creator can see. The result is recorded through source sync.
 */
import { ulid } from '../domain/ids.js';
import { mapIssues, mapMacros, mapReadings, asOfDay } from '../domain/sourcemap.js';
import { ImpasseError, TxnConflictError } from '../store/errors.js';
import { applyUpdates, SYNC_BATCH_MAX } from './sync.js';
import { readHead, headRecord, headLoad } from '../store/ledger.js';
import { getMany } from '../store/many.js';

export const SCOPE_INDEX = 'scope-index';
const MAX_PAGES = 20;
/** Issues one scope reads. A query that matches more is cut and the preview says so. */
export const MAX_SCOPE_ISSUES = 200;
/**
 * Share of the site's ledger one person's scopes may add, in percent. Commitments are
 * never removed, so without this one user could fill the site for everyone, for good.
 */
export const PERSON_SHARE_PCT = 60;

/**
 * @typedef {{name:string, jql:string, asOf?:boolean, timeZone?:string, pages?:{pageId:string, subjectKey?:string|null}[]}} ScopeDef
 * @typedef {{asUserSearch:(jql:string, extra:string[], max?:number)=>Promise<any[]>, asUserDateFields:()=>Promise<{id:string,name:string}[]>}} JiraPort
 * @typedef {{asUserReadPages:(ids:string[])=>Promise<any[]>}} ConfluencePort
 */

/** @param {any} def */
export function validateDef(def) {
  if (!def || typeof def !== 'object') throw new ImpasseError('INVALID_INPUT', 'Describe the scope.');
  const name = String(def.name ?? '').trim();
  if (!name || name.length > 80) throw new ImpasseError('INVALID_INPUT', 'Give the scope a name of up to 80 characters.');
  const jql = String(def.jql ?? '').trim();
  if (!jql || jql.length > 2000) throw new ImpasseError('INVALID_INPUT', 'Enter a JQL query of up to 2,000 characters.');
  const pages = Array.isArray(def.pages) ? def.pages : [];
  if (pages.length > MAX_PAGES) throw new ImpasseError('INVALID_INPUT', `A scope can include at most ${MAX_PAGES} pages.`);
  for (const p of pages) if (!/^\d{1,20}$/.test(String(p?.pageId ?? ''))) throw new ImpasseError('INVALID_INPUT', 'Page ids are numbers.');
  for (const p of pages) if (p?.subjectKey && !/^[A-Z][A-Z0-9_]{1,9}-\d{1,7}$/.test(String(p.subjectKey).toUpperCase())) throw new ImpasseError('INVALID_INPUT', 'Enter the issue as a key, such as KEY-12.');
  return { name, jql, asOf: def.asOf !== false, timeZone: typeof def.timeZone === 'string' ? def.timeZone.slice(0, 64) : undefined, pages: pages.map((/** @type {any} */ p) => ({ pageId: String(p.pageId), subjectKey: p.subjectKey ? String(p.subjectKey).toUpperCase() : null })) };
}

/**
 * Preview: what would be recorded. Nothing is written.
 * @param {{jira:JiraPort, confluence:ConfluencePort, now?:()=>number, store?:any}} deps @param {ScopeDef} rawDef
 */
export async function discoverPreview(deps, rawDef) {
  const def = validateDef(rawDef);
  const fields = await deps.jira.asUserDateFields().catch(() => []);
  const startFieldId = fields.find((f) => /^start date$/i.test(f.name))?.id ?? null;
  const found = await deps.jira.asUserSearch(def.jql, startFieldId ? [startFieldId] : [], MAX_SCOPE_ISSUES + 1);
  const truncated = found.length > MAX_SCOPE_ISSUES;
  const issues = found.slice(0, MAX_SCOPE_ISSUES);
  // "Not started / not finished as of" facts unless the definition opts out (asOf: false).
  const day = def.asOf === false ? null : asOfDay((deps.now ?? Date.now)(), def.timeZone);
  const asOf = day?.date ?? null;
  const mapped = mapIssues(issues, { startFieldId, asOf, asOfBasis: day?.basis ?? null });
  const pages = def.pages.length ? await deps.confluence.asUserReadPages(def.pages.map((p) => p.pageId)) : [];
  const updates = mapped.updates.filter((u) => !u.absent);
  const invalid = [...mapped.invalid];
  /** @type {any[]} */
  const attention = [];
  for (const page of pages) {
    const subjectKey = def.pages.find((p) => p.pageId === page.id)?.subjectKey ?? null;
    const macros = mapMacros(page, mapped.keyToId);
    const readings = mapReadings({ ...page, subjectKey }, mapped.keyToId);
    updates.push(...macros.updates, ...readings.updates);
    invalid.push(...macros.invalid);
    attention.push(...readings.attention.map((a) => ({ ...a, pageId: page.id })));
  }
  const projects = [...new Set(issues.map((i) => String(i.fields?.project?.key ?? '')).filter(Boolean))].sort();
  const capacity = deps.store ? await projectedCapacity(deps.store, mapped.events, updates) : null;
  return {
    def,
    startFieldId,
    events: mapped.events,
    updates,
    invalid,
    attention,
    projects,
    counts: {
      issues: issues.length,
      commitments: updates.length,
      needConfirmation: updates.filter((u) => u.commitment.status === 'UNCONFIRMED').length + attention.length,
      couldNotRead: invalid.length,
      notDoneAsOf: updates.filter((u) => u.cid.startsWith('n:')).length,
      asOf,
      asOfBasis: day?.basis ?? null,
      truncated,
      maxIssues: MAX_SCOPE_ISSUES,
      ...(capacity ? { capacityUsedPct: capacity.usedPct, capacityAfterPct: capacity.afterPct, fits: capacity.fits } : {}),
    },
  };
}

/**
 * Create a scope from a definition: discovery as the user, then source sync.
 * @param {{store:any, now:()=>number, sleep?:any, jira:JiraPort, confluence:ConfluencePort}} deps
 * @param {string} principal @param {ScopeDef} rawDef
 */
export async function createScope(deps, principal, rawDef) {
  const preview = await discoverPreview(deps, rawDef);
  if (preview.counts.issues === 0) throw new ImpasseError('INVALID_INPUT', 'That query found no issues you can view.');
  // Refuse before writing anything: a scope that stops half-way would leave commitments behind
  // that no scope owns, using the site's capacity for good.
  if (preview.counts.fits === false) {
    throw new ImpasseError('CAPACITY', `This scope would take the site's commitment ledger to ${preview.counts.capacityAfterPct}% of its capacity. Narrow the query; nothing was recorded.`, { usedPct: preview.counts.capacityUsedPct, afterPct: preview.counts.capacityAfterPct });
  }
  const addedPct = Math.max(0, (preview.counts.capacityAfterPct ?? 0) - (preview.counts.capacityUsedPct ?? 0));
  const usedByYou = await shareOf(deps.store, principal);
  if (deps.store && usedByYou + addedPct > PERSON_SHARE_PCT) {
    throw new ImpasseError('CAPACITY', `Your scopes already use ${usedByYou}% of this site's commitment capacity and this one would add ${addedPct}%. One person can use at most ${PERSON_SHARE_PCT}%, so others can still create scopes. Narrow the query; nothing was recorded.`, { usedByYou, addedPct, limitPct: PERSON_SHARE_PCT });
  }
  const updates = preview.updates.map((u, i) => ({ ...u, event: i === 0 ? preview.events : [] }));
  if (updates.length === 0) updates.push({ cid: '__events_only__', event: preview.events });
  for (let i = 0; i < updates.length; i += SYNC_BATCH_MAX) {
    await applyUpdates(deps, updates.slice(i, i + SYNC_BATCH_MAX).filter((u) => u.cid !== '__events_only__' || u.event.length), { actor: principal });
  }
  const id = `scope:${ulid(deps.now())}`;
  const scope = {
    id,
    rev: 1,
    ownerId: principal,
    name: preview.def.name,
    definition: { jql: preview.def.jql, pages: preview.def.pages, projects: preview.projects, startFieldId: preview.startFieldId, asOf: preview.counts.asOf ? { date: preview.counts.asOf, basis: preview.counts.asOfBasis } : null },
    members: preview.updates.map((u) => u.cid).sort(),
    attention: preview.attention.slice(0, 50),
    invalid: preview.invalid.slice(0, 50),
    createdAt: deps.now(),
    addedPct,
    lastReceiptHash: null,
  };
  await deps.store.transact([{ op: 'set', entity: 'scope', key: id, value: scope, cond: [{ attr: 'rev', op: 'notExists' }] }]);
  await addToIndex(deps.store, id);
  if (preview.startFieldId) {
    // Install-wide: lets background refreshes read start dates without a scope.
    await deps.store.transact([{ op: 'set', entity: 'settings', key: 'jira-fields', value: { version: 1, startFieldId: preview.startFieldId }, cond: [{ attr: 'version', op: 'notExists' }] }]).catch((/** @type {any} */ e) => {
      if (!(e instanceof TxnConflictError)) throw e;
    });
  }
  return { scopeId: id, counts: preview.counts };
}

/**
 * The ledger head's size if these events and commitments were added, against its limit.
 * Exact for the encoding the ledger stores (compressed size and uncompressed bound); a 5% margin covers revisions and concurrent writers.
 * @param {any} store @param {any[]} events @param {any[]} updates
 */
export async function projectedCapacity(store, events, updates) {
  const head = await readHead(store);
  const size = (/** @type {any} */ m) => headLoad(headRecord(m, head.version + 1, Date.now()));
  const ev = new Map(head.events.map((e) => [e.id, e]));
  for (const e of events) if (!ev.has(e.id)) ev.set(e.id, e);
  const cs = new Map(head.commitments.map((c) => [c.id, c]));
  for (const u of updates) if (!cs.has(u.cid)) cs.set(u.cid, { ...u.commitment, id: u.cid, rev: 1 });
  const used = size(head);
  const after = size({ events: [...ev.values()], commitments: [...cs.values()] });
  return { usedPct: Math.ceil(100 * used), afterPct: Math.ceil(100 * after), fits: after <= 0.95 };
}

/**
 * The share of the site's ledger, in percent, that `principal`'s scopes added when created.
 * @param {any} store @param {string} principal
 */
export async function shareOf(store, principal) {
  if (!store) return 0;
  const ids = (await store.get('settings', SCOPE_INDEX))?.ids ?? [];
  const scopes = await getMany(store, 'scope', ids);
  return scopes.filter((sc) => sc?.ownerId === principal).reduce((n, sc) => n + (Number.isFinite(sc.addedPct) ? sc.addedPct : 0), 0);
}

/** @param {any} store @param {string} id */
export async function addToIndex(store, id) {
  for (let i = 0; i < 8; i++) {
    const cur = await store.get('settings', SCOPE_INDEX);
    const ids = [...new Set([...(cur?.ids ?? []), id])].sort();
    try {
      await store.transact([{ op: 'set', entity: 'settings', key: SCOPE_INDEX, value: { version: (cur?.version ?? 0) + 1, ids }, cond: cur ? [{ attr: 'version', op: 'equalTo', value: cur.version }] : [{ attr: 'version', op: 'notExists' }] }]);
      return;
    } catch (err) {
      if (!(err instanceof TxnConflictError)) throw err;
    }
  }
  throw new ImpasseError('BUSY_RETRY', 'Busy; try again.');
}
