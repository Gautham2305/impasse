// @ts-check
/**
 * Pure mapping from product data to commitments (blueprint §3).
 * One source fact → one commitment → one edge. Ids use issue ids, not keys.
 * New commitments from fields/links/macros are CONFIRMED (the source is the
 * owner's own structured statement); text readings start UNCONFIRMED.
 * Owner-declared levers (strength, flex, cost) are never taken from sync.
 */
import { hashOf, sha256Hex } from './canonical.js';
import { parseDate, formatDate } from './dates.js';
import { extractReadings, normalizeText } from './extract.js';

export const MACRO_KEY = 'impasse-commitment';
export const ESTIMATE_ASSUMPTION = '1 estimate day = 1 calendar day (8 h)';

/** Jira field commitments Impasse can write back, by cid suffix. */
export const FIELD_NAMES = Object.freeze({ due: 'Due date', start: 'Start date', est: 'Original estimate' });
export const FIELD_CID = /^j:(\d{1,18}):(due|start|est)$/;

/**
 * The fingerprint sync records for a Jira field holding `value` (same formula as mapIssues).
 * Null for anything that is not a writable Jira field commitment.
 * @param {string} cid @param {any} value
 */
export function fieldFingerprint(cid, value) {
  const m = FIELD_CID.exec(cid);
  return m ? hashOf({ f: FIELD_NAMES[/** @type {'due'|'start'|'est'} */ (m[2])], v: value }) : null;
}

/**
 * The earliest calendar date anywhere on Earth at `nowMs` (UTC-12). A fact recorded
 * "as of" this date is true in every time zone.
 * @param {number} nowMs
 */
export const asOfDate = (nowMs) => new Date(nowMs - 12 * 3600_000).toISOString().slice(0, 10);

/** The longest work item title kept in a label; longer ones end at a word, with an ellipsis. */
const TITLE_MAX = 120;
/** @param {unknown} summary */
function shortTitle(summary) {
  const s = String(summary ?? '').replace(/\s+/g, ' ').trim();
  if (s.length <= TITLE_MAX) return s;
  const cut = s.slice(0, TITLE_MAX - 1);
  const word = cut.lastIndexOf(' ');
  return `${(word > TITLE_MAX / 2 ? cut.slice(0, word) : cut).trimEnd()}…`;
}

/**
 * Which calendar day "today" is for a status fact, and by whose calendar. Dates in
 * Impasse carry no time zone, so the day must be the one the person recording the fact
 * is living in: a UTC day can already be tomorrow for them (which would overstate the
 * earliest start) or still yesterday. The clock is always the server's; only the zone
 * comes from the user. Without a usable zone it falls back to `asOfDate`, the day
 * already reached everywhere, and says so.
 * @param {number} nowMs @param {unknown} [timeZone] IANA name, e.g. Asia/Kolkata
 * @returns {{date:string, basis:string}} basis: the UTC offset that day was read in
 */
export function asOfDay(nowMs, timeZone) {
  if (typeof timeZone === 'string' && /^[A-Za-z][A-Za-z0-9_+\-/]{0,63}$/.test(timeZone)) {
    try {
      const parts = new Intl.DateTimeFormat('en-US', { timeZone, calendar: 'gregory', numberingSystem: 'latn', year: 'numeric', month: '2-digit', day: '2-digit', timeZoneName: 'longOffset' }).formatToParts(nowMs);
      const get = (/** @type {string} */ t) => parts.find((p) => p.type === t)?.value ?? '';
      const date = `${get('year')}-${get('month')}-${get('day')}`;
      const basis = get('timeZoneName').replace(/^GMT/, 'UTC').replace(/\+00:00$/, '');
      if (/^\d{4}-\d{2}-\d{2}$/.test(date) && /^UTC([+-]\d{2}:\d{2})?$/.test(basis)) return { date, basis };
    } catch { /* not a zone this runtime knows */ }
  }
  return { date: asOfDate(nowMs), basis: 'UTC-12:00, the earliest date worldwide' };
}

/**
 * @param {any[]} issues   Jira search results
 * @param {{startFieldId?: string|null, asOf?: string|null, asOfBasis?: string|null}} [opts]
 *   asOf (YYYY-MM-DD): record, for each issue Jira shows as not started or in progress,
 *   the durable fact that it had not started (finished) by that date. Only discovery
 *   passes it; the facts never change afterwards, so they cause no daily churn.
 */
export function mapIssues(issues, opts = {}) {
  const ids = new Set(issues.map((i) => String(i.id)));
  /** @type {any[]} */
  const events = [];
  /** @type {any[]} */
  const updates = [];
  /** @type {{ref:string, reason:string, src?:string}[]} */
  const invalid = [];
  /** @type {Map<string, string>} */
  const keyToId = new Map();
  const seenLinks = new Set();
  /** @type {Map<string, any>} */
  const ownerById = new Map();
  for (const i of issues) {
    const f = i.fields ?? {};
    const acct = f.assignee?.accountId ?? f.reporter?.accountId ?? null;
    ownerById.set(String(i.id), acct ? { accountId: acct, name: f.assignee?.displayName ?? f.reporter?.displayName ?? null, team: String(f.project?.name ?? f.project?.key ?? '') } : null);
  }
  for (const i of issues) {
    const id = String(i.id);
    const f = i.fields ?? {};
    keyToId.set(i.key, id);
    const label = `${i.key} ${shortTitle(f.summary)}`.trim();
    const lane = String(f.project?.name ?? f.project?.key ?? '');
    events.push({ id: `e:${id}:s`, kind: 'start', task: id, lane, label: `${label} starts` }, { id: `e:${id}:f`, kind: 'finish', task: id, lane, label });
    const owner = f.assignee?.accountId ?? f.reporter?.accountId ?? null;
    const ownerObj = owner ? { accountId: owner, name: f.assignee?.displayName ?? f.reporter?.displayName ?? null, team: lane } : null;
    const version = Date.parse(f.updated ?? '') || 0;
    const base = (/** @type {string} */ cid, /** @type {any} */ c, /** @type {string} */ fieldName) => ({
      cid,
      commitment: { ...c, id: cid, strength: 'HARD', status: 'CONFIRMED', owner: ownerObj, src: `i:${id}`, source: { type: 'jira-field', ref: i.key, label: `${i.key} · ${fieldName}` } },
      ownerId: owner,
      fingerprint: hashOf({ f: fieldName, v: c.value }),
      sourceVersion: version,
    });
    const date = (/** @type {any} */ raw, /** @type {string} */ what) => {
      if (raw === null || raw === undefined || raw === '') return null;
      try {
        return formatDate(parseDate(String(raw).slice(0, 10)));
      } catch {
        invalid.push({ ref: `${i.key}:${what}`, reason: 'INVALID_DATE', src: `i:${id}` });
        return null;
      }
    };
    // A field missing from the response (time tracking switched off, field hidden) says
    // nothing about its value: `unknown` absents are never read as a cleared value.
    const missing = (/** @type {string} */ k) => !Object.prototype.hasOwnProperty.call(f, k);
    const due = date(f.duedate, 'due');
    updates.push(due ? base(`j:${id}:due`, { kind: 'DEADLINE', subject: { event: `e:${id}:f` }, value: due }, FIELD_NAMES.due) : { cid: `j:${id}:due`, absent: true, unknown: missing('duedate') });
    const startRaw = opts.startFieldId ? f[opts.startFieldId] : null;
    const start = date(startRaw, 'start');
    updates.push(start ? base(`j:${id}:start`, { kind: 'RELEASE', subject: { event: `e:${id}:s` }, value: start }, FIELD_NAMES.start) : { cid: `j:${id}:start`, absent: true, unknown: !opts.startFieldId || missing(opts.startFieldId) });
    const est = f.timeoriginalestimate;
    if (Number.isSafeInteger(est) && est > 0) {
      const days = Math.ceil(est / 28800);
      if (days <= 3650) updates.push({ ...base(`j:${id}:est`, { kind: 'DURATION', subject: { task: id }, value: days }, FIELD_NAMES.est), assumption: ESTIMATE_ASSUMPTION });
      else invalid.push({ ref: `${i.key}:estimate`, reason: 'INVALID_NUMBER', src: `i:${id}` });
    } else updates.push({ cid: `j:${id}:est`, absent: true, unknown: missing('timeoriginalestimate') });
    const category = String(f.status?.statusCategory?.key ?? '');
    if (opts.asOf && (category === 'new' || category === 'indeterminate')) {
      const started = category === 'indeterminate';
      const cid = `n:${id}:${opts.asOf}`;
      const label = `${i.key} · ${started ? 'not finished' : 'not started'} in Jira as of ${opts.asOf}${opts.asOfBasis ? ` (${opts.asOfBasis})` : ''}`;
      updates.push({
        cid,
        commitment: { id: cid, kind: 'RELEASE', subject: { event: `e:${id}:${started ? 'f' : 's'}` }, value: opts.asOf, strength: 'HARD', status: 'CONFIRMED', owner: ownerObj, src: `i:${id}`, source: { type: 'jira-status', ref: i.key, label, status: String(f.status?.name ?? '') } },
        ownerId: owner,
        fingerprint: hashOf({ asOf: opts.asOf, category }),
        sourceVersion: version,
      });
    }
    for (const l of f.issuelinks ?? []) {
      if (!isBlocksType(l?.type) || seenLinks.has(String(l.id))) continue;
      const other = l.outwardIssue ?? l.inwardIssue;
      if (!other || !ids.has(String(other.id))) continue; // outside the scope: not a commitment here
      seenLinks.add(String(l.id));
      const [blocker, blocked] = l.outwardIssue ? [id, String(other.id)] : [String(other.id), id];
      const blockerKey = l.outwardIssue ? i.key : other.key;
      const blockedKey = l.outwardIssue ? other.key : i.key;
      const cid = `jl:${l.id}`;
      updates.push({
        cid,
        commitment: {
          id: cid, kind: 'PRECEDENCE', subject: { from: `e:${blocker}:f`, to: `e:${blocked}:s` }, value: 0, strength: 'HARD', status: 'CONFIRMED',
          // the blocked side lives with the dependency (and any overlap granted on it)
          owner: ownerById.get(blocked) ?? null, src: [`i:${blocker}`, `i:${blocked}`].sort().join(','), source: { type: 'jira-link', ref: `${blockerKey} blocks ${blockedKey}`, label: `${blockerKey} blocks ${blockedKey}` },
        },
        ownerId: ownerById.get(blocked)?.accountId ?? undefined,
        fingerprint: hashOf({ link: String(l.id), blocker, blocked }),
        sourceVersion: version,
      });
    }
  }
  return { events, updates, invalid, keyToId };
}

/**
 * Jira's dependency link type. Sites may rename "Blocks", so the outward
 * description ("blocks") identifies it as well as the name.
 * @param {any} type
 */
export const isBlocksType = (type) => String(type?.name ?? '').trim().toLowerCase() === 'blocks' || String(type?.outward ?? '').trim().toLowerCase() === 'blocks';

/** Walk ADF and yield nodes. @param {any} node @param {(n:any)=>void} fn */
function walk(node, fn) {
  if (!node || typeof node !== 'object') return;
  fn(node);
  for (const c of node.content ?? []) walk(c, fn);
}

/**
 * Text for inline nodes people use in policies: the date picker (a UTC-midnight
 * timestamp, written as YYYY-MM-DD), a smart link to a Jira issue (its key),
 * mentions and status labels. Anything else contributes nothing.
 * @param {any} m
 */
function inlineText(m) {
  if (m.type === 'date') {
    const ms = Number(m.attrs?.timestamp);
    return Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString().slice(0, 10) : '';
  }
  if (m.type === 'inlineCard' || m.type === 'blockCard') {
    const key = /\/browse\/([A-Z][A-Z0-9_]{1,9}-\d{1,7})(?:[/?#]|$)/.exec(String(m.attrs?.url ?? ''))?.[1];
    return key ?? '';
  }
  if (m.type === 'mention' || m.type === 'status') return String(m.attrs?.text ?? '');
  return '';
}

/** Plain text of an ADF document, one block per line. @param {any} adf */
export function adfText(adf) {
  /** @type {string[]} */
  const blocks = [];
  walk(adf, (n) => {
    if (n.type === 'paragraph' || n.type === 'heading' || n.type === 'listItem' || n.type === 'tableCell' || n.type === 'taskItem' || n.type === 'decisionItem') {
      let t = '';
      walk(n, (m) => {
        if (m.type === 'text') t += m.text ?? '';
        if (m.type === 'hardBreak') t += ' ';
        t += inlineText(m);
      });
      t = t.trim();
      // every block is its own sentence (headings and cells have no full stop)
      if (t) blocks.push(/[.!?;:]$/.test(t) ? t : `${t}.`);
    }
  });
  return [...new Set(blocks)].join('\n');
}

/**
 * Impasse commitment macros on a page.
 * @param {{id:string, version:number, adf:any, ownerId?:string|null}} page @param {Map<string, string>} keyToId
 */
export function mapMacros(page, keyToId) {
  /** @type {any[]} */
  const updates = [];
  /** @type {{ref:string, reason:string, src?:string}[]} */
  const invalid = [];
  walk(page.adf, (n) => {
    if (!/extension/i.test(String(n.type)) || !String(n.attrs?.extensionKey ?? '').includes(MACRO_KEY)) return;
    const p = n.attrs?.parameters?.guestParams ?? n.attrs?.parameters?.config ?? n.attrs?.parameters ?? {};
    const localId = String(n.attrs?.localId ?? p.localId ?? '');
    if (!localId) return;
    const cid = `c:${page.id}:${sha256Hex(localId).slice(0, 12)}`;
    const ev = (/** @type {string} */ key, /** @type {string} */ point) => {
      const id = keyToId.get(String(key ?? '').trim().toUpperCase());
      return id ? `e:${id}:${point === 'start' ? 's' : 'f'}` : null;
    };
    const kind = String(p.kind ?? '').toUpperCase();
    const to = ev(p.toKey ?? p.subjectKey, p.toPoint ?? 'finish');
    const from = ev(p.fromKey, p.fromPoint ?? 'finish');
    /** @type {any} */
    let subject = null;
    if ((kind === 'PRECEDENCE' || kind === 'MAX_GAP') && from && to) subject = { from, to };
    if ((kind === 'DEADLINE' || kind === 'RELEASE') && to) subject = { event: to };
    if (!subject) {
      invalid.push({ ref: cid, reason: 'NEEDS_SUBJECT', src: `p:${page.id}` });
      return;
    }
    const tasks = [subject.from, subject.to, subject.event].filter(Boolean).map((e) => `i:${String(e).split(':')[1]}`);
    const value = kind === 'DEADLINE' || kind === 'RELEASE' ? String(p.value ?? '') : Number(p.value);
    const strength = String(p.strength ?? 'HARD').toUpperCase() === 'NEGOTIABLE' ? 'NEGOTIABLE' : 'HARD';
    updates.push({
      cid,
      commitment: {
        id: cid, kind, subject, value, strength,
        flex: strength === 'NEGOTIABLE' ? Number(p.flex ?? 0) : 0,
        cost: Number(p.cost ?? 1),
        status: 'CONFIRMED',
        owner: p.ownerAccountId ? { accountId: String(p.ownerAccountId) } : page.ownerId ? { accountId: String(page.ownerId) } : null,
        src: [`p:${page.id}`, ...new Set(tasks)].sort().join(','),
        source: { type: 'confluence-macro', ref: page.id, version: page.version, label: String(p.label ?? 'Commitment macro').slice(0, 120) },
        label: p.label ? String(p.label).slice(0, 200) : undefined,
      },
      ownerId: p.ownerAccountId ? String(p.ownerAccountId) : page.ownerId ? String(page.ownerId) : undefined,
      fingerprint: hashOf({ macro: p }),
      sourceVersion: page.version,
    });
  });
  return { updates, invalid };
}

/**
 * Text readings on a page (deterministic extractor). Readings start UNCONFIRMED.
 * Owner: the page owner (who alone can confirm or dismiss them).
 * @param {{id:string, version:number, adf:any, subjectKey?:string|null, ownerId?:string|null}} page
 * @param {Map<string, string>} keyToId
 */
export function mapReadings(page, keyToId) {
  const pageOwner = page.ownerId ? { accountId: String(page.ownerId) } : null;
  const text = adfText(page.adf);
  const { candidates: raw, truncated } = extractReadings(text, { defaultSubjectKey: page.subjectKey ?? undefined });
  // "UTF-8" or "ISO-8601" look like issue keys. A key counts only if its project is one of
  // the scope's projects; an unknown key of a scope project still needs a human (NEEDS_SUBJECT).
  const projects = new Set([...keyToId.keys(), ...(page.subjectKey ? [page.subjectKey] : [])].map((k) => k.split('-')[0]));
  const candidates = raw.map((c) => {
    const keys = c.issueKeys.filter((k) => projects.has(k.split('-')[0]));
    if (keys.length === c.issueKeys.length) return c;
    const issueKeys = keys.length ? keys : page.subjectKey ? [page.subjectKey] : [];
    return { ...c, issueKeys, flags: issueKeys.length ? c.flags.filter((f) => f !== 'NEEDS_SUBJECT') : [...new Set([...c.flags, 'NEEDS_SUBJECT'])] };
  });
  /** @type {any[]} */
  const updates = [];
  /** @type {any[]} */
  const attention = [];
  for (const c of candidates) {
    const quoteHash = sha256Hex(normalizeText(c.quote)).slice(0, 12);
    const cid = `t:page:${page.id}:${quoteHash}:${c.kind[0]}`;
    const flags = [...c.flags];
    /** @type {any} */
    let subject = null;
    if (c.kind === 'PRECEDENCE') {
      const anchors = c.issueKeys.filter((k) => k !== page.subjectKey);
      const anchor = anchors.length === 1 ? keyToId.get(anchors[0]) : null;
      const subj = page.subjectKey ? keyToId.get(page.subjectKey) : null;
      if (anchor && subj && anchor !== subj) subject = { from: `e:${anchor}:f`, to: `e:${subj}:f` };
    } else {
      const keys = c.issueKeys.length ? c.issueKeys : page.subjectKey ? [page.subjectKey] : [];
      const id = keys.length === 1 ? keyToId.get(keys[0]) : null;
      if (id) subject = { event: c.kind === 'RELEASE' ? `e:${id}:s` : `e:${id}:f` };
    }
    if (!subject && !flags.includes('NEEDS_SUBJECT')) flags.push('NEEDS_SUBJECT');
    if (!subject || c.value === null) {
      attention.push({ cid, kind: c.kind, quote: c.quote, flags });
      continue;
    }
    const tasks = [subject.from, subject.to, subject.event].filter(Boolean).map((e) => `i:${String(e).split(':')[1]}`);
    updates.push({
      cid,
      commitment: {
        id: cid, kind: c.kind, subject, value: c.value, strength: 'HARD', status: 'UNCONFIRMED',
        owner: pageOwner,
        src: [`p:${page.id}`, ...new Set(tasks)].sort().join(','),
        // subjectKey: the scope's subject issue for this page, kept so a later re-read of the page
        // (accept, sweep, revalidation) resolves the reading the same way without the scope.
        source: { type: 'text', ref: page.id, version: page.version, quote: c.quote, label: 'Reading from page text', subjectKey: page.subjectKey ?? null },
        flags,
      },
      ownerId: pageOwner ? pageOwner.accountId : undefined,
      fingerprint: hashOf({ quote: normalizeText(c.quote) }),
      contextHash: hashOf({ context: normalizeText(c.context) }),
      sourceVersion: page.version,
    });
  }
  return { updates, attention, truncated };
}
