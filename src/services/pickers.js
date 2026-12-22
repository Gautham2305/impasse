// @ts-check
/**
 * Source pickers for guided analysis creation. Read-only and as the user: Jira
 * and Confluence apply the user's own permissions, so a picker never shows what
 * the user could not open themselves. Nothing here touches the ledger.
 *
 * Confluence has no full-text page search under Impasse's scopes (that needs
 * search:confluence, not requested): pages are matched by exact title, or by
 * title among the user's recently updated visible pages. Pasting a page link
 * or id remains the fallback for anything else.
 */
import { ImpasseError } from '../store/errors.js';
import { needsConsent } from '../authz/oracle.js';

const MAX_QUERY = 80;

/** @param {unknown} q */
function cleanQuery(q) {
  const s = typeof q === 'string' ? q.replace(/[\u0000-\u001f]/g, ' ').trim() : '';
  if (s.length > MAX_QUERY) throw new ImpasseError('INVALID_INPUT', `Search for up to ${MAX_QUERY} characters.`);
  return s;
}

/**
 * @typedef {{
 *   findProjects:(q:string)=>Promise<{key:string,name:string}[]>,
 *   findIssues:(q:string)=>Promise<{key:string,summary:string}[]>,
 *   issueByKey:(key:string)=>Promise<{key:string,summary:string}|null>,
 *   pagesTitled:(t:string)=>Promise<{id:string,title:string,spaceId:string|null}[]>,
 *   recentPages:()=>Promise<{id:string,title:string,spaceId:string|null}[]>,
 *   pageTitles:(ids:string[])=>Promise<{id:string,title:string,spaceId:string|null}[]>,
 * }} PickerPort
 */

/**
 * A failed source read must reach the user as a failure, never as "no matches".
 * Consent errors pass through untouched so the platform can show "Allow access".
 * @param {unknown} err @param {string} what
 */
function sourceFailure(err, what) {
  if (err instanceof ImpasseError || needsConsent(err)) return err;
  const limited = /** @type {any} */ (err)?.code === 'RATE_LIMITED';
  return new ImpasseError(limited ? 'RATE_LIMITED' : 'SOURCE_UNAVAILABLE', limited ? `${what} is limiting requests right now. Wait a moment, then try again.` : `${what} didn’t answer this search. Try again.`);
}

/** A complete work item key, alone or in a pasted Jira link. @param {string} q */
function exactKey(q) {
  const m = /^([A-Z][A-Z0-9_]{0,19}-\d{1,9})$/i.exec(q) ?? /\/browse\/([A-Z][A-Z0-9_]{0,19}-\d{1,9})(?:[/?#]|$)/i.exec(q);
  return m ? m[1].toUpperCase() : null;
}

/** @param {PickerPort} port @param {unknown} query */
export async function findProjects(port, query) {
  const q = cleanQuery(query);
  const rows = await port.findProjects(q).catch((/** @type {unknown} */ err) => { throw sourceFailure(err, 'Jira'); });
  return rows.filter((p) => /^[A-Z][A-Z0-9_]{0,19}$/.test(p.key)).slice(0, 20);
}

/**
 * Suggestions, plus a direct read when the text is a complete key: that read is what
 * makes an exact key reliable, whatever state Jira's suggestion index is in.
 * @param {PickerPort} port @param {unknown} query
 */
export async function findIssues(port, query) {
  const q = cleanQuery(query);
  if (q.length < 2) return [];
  const seen = new Set();
  const out = [];
  const key = exactKey(q);
  const [direct, suggested] = await Promise.allSettled([key ? port.issueByKey(key) : Promise.resolve(null), port.findIssues(key ?? q)]);
  for (const r of [direct, suggested]) if (r.status === 'rejected' && needsConsent(r.reason)) throw r.reason;
  const exact = direct.status === 'fulfilled' ? direct.value : null;
  const rows = suggested.status === 'fulfilled' ? suggested.value : [];
  // One of the two may fail and the other still answer; but never report "nothing" when a read failed.
  const failed = direct.status === 'rejected' ? direct.reason : suggested.status === 'rejected' ? suggested.reason : null;
  if (failed && !exact && rows.length === 0) throw sourceFailure(failed, 'Jira');
  for (const i of [...(exact ? [exact] : []), ...rows]) {
    if (!/^[A-Z][A-Z0-9_]{0,19}-\d{1,9}$/.test(i.key) || seen.has(i.key)) continue;
    seen.add(i.key);
    out.push({ key: i.key, summary: i.summary.slice(0, 200) });
  }
  return out.slice(0, 20);
}

/**
 * @param {PickerPort} port @param {unknown} query
 * @returns {Promise<{available:boolean, pages:{id:string,title:string}[]}>}
 */
export async function findPages(port, query) {
  const q = cleanQuery(query);
  try {
    const [exact, recent] = await Promise.all([q ? port.pagesTitled(q) : Promise.resolve([]), port.recentPages()]);
    const needle = q.toLowerCase();
    const seen = new Set();
    const pages = [];
    for (const p of [...exact, ...recent.filter((r) => !needle || r.title.toLowerCase().includes(needle))]) {
      if (!/^\d{1,20}$/.test(p.id) || seen.has(p.id)) continue;
      seen.add(p.id);
      pages.push({ id: p.id, title: p.title.slice(0, 200) });
    }
    return { available: true, pages: pages.slice(0, 20) };
  } catch (err) {
    if (err instanceof ImpasseError || needsConsent(err)) throw err;
    if (/** @type {any} */ (err)?.code === 'RATE_LIMITED') throw sourceFailure(err, 'Confluence');
    // Confluence not connected to this installation, or unreachable: the paste fallback still works.
    return { available: false, pages: [] };
  }
}

/** Titles for pasted page ids; ids the user cannot view are simply absent. @param {PickerPort} port @param {unknown} ids */
export async function pageTitles(port, ids) {
  const list = Array.isArray(ids) ? ids.map(String).filter((id) => /^\d{1,20}$/.test(id)).slice(0, 20) : [];
  if (!list.length) return [];
  try {
    return (await port.pageTitles(list)).map((p) => ({ id: p.id, title: p.title.slice(0, 200) }));
  } catch (err) {
    // "Couldn't ask" is not "not there": the page may be perfectly fine.
    throw sourceFailure(err, 'Confluence');
  }
}
