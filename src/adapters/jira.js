// @ts-check
/**
 * Jira REST adapter. asUser* calls run with the invoking user's permissions
 * (Jira enforces project permissions and issue security). asApp* calls are
 * allowed only from services/sync, services/fingerprint and services/notify
 * (enforced by test/boundaries.test.js).
 */
import api, { route } from '@forge/api';
import { json, JSON_HEADERS, safeIds, SourceError } from './http.js';

const ISSUE_FIELDS = ['summary', 'duedate', 'timeoriginalestimate', 'issuelinks', 'assignee', 'reporter', 'project', 'updated', 'status'];

/** @param {any} requester @param {string[]} ids @param {string[]} fields */
async function readByIds(requester, ids, fields) {
  const clean = safeIds(ids);
  const out = [];
  // Bulk fetch, not JQL `id in (…)`: it leaves out what the caller cannot see or what
  // no longer exists, where JQL can reject the whole query with HTTP 400.
  for (let i = 0; i < clean.length; i += 100) {
    const res = await requester.requestJira(route`/rest/api/3/issue/bulkfetch`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ issueIdsOrKeys: clean.slice(i, i + 100), fields }),
    });
    const body = await json(res, 'BULKFETCH');
    // Errors here are retriable ones, not "not visible": fail the whole read.
    if (body.issueErrors?.length) throw new SourceError('HTTP_BULKFETCH', 503);
    out.push(...(body.issues ?? []));
  }
  return out;
}

/** Visibility oracle backend: which of these issue ids can the user see? @param {string[]} ids */
export async function asUserVisibleIssues(ids) {
  const issues = await readByIds(api.asUser(), ids, ['summary']);
  return new Set(issues.map((/** @type {any} */ i) => String(i.id)));
}

/** Discovery as the user: issues matching a JQL (bounded). @param {string} jql @param {string[]} extraFields */
export async function asUserSearch(jql, extraFields = [], max = 200) {
  const out = [];
  let nextPageToken;
  do {
    const res = await api.asUser().requestJira(route`/rest/api/3/search/jql`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ jql, fields: [...ISSUE_FIELDS, ...extraFields], maxResults: 100, ...(nextPageToken ? { nextPageToken } : {}) }),
    });
    const body = await json(res, 'SEARCH');
    out.push(...(body.issues ?? []));
    nextPageToken = body.nextPageToken;
  } while (nextPageToken && out.length < max);
  return out.slice(0, max);
}

/** Projects (by key) the user can browse. @param {string[]} keys */
export async function asUserBrowsableProjects(keys) {
  const ok = new Set();
  for (const key of keys) {
    if (!/^[A-Z][A-Z0-9_]{0,19}$/.test(key)) continue;
    const res = await api.asUser().requestJira(route`/rest/api/3/mypermissions?projectKey=${key}&permissions=BROWSE_PROJECTS`, { headers: { Accept: 'application/json' } });
    if (!res.ok) continue;
    const body = await res.json();
    if (body?.permissions?.BROWSE_PROJECTS?.havePermission) ok.add(key);
  }
  return ok;
}

/** Can the user edit this issue right now? (write-back pre-check, A5) @param {string} issueId */
export async function asUserCanEditIssue(issueId) {
  safeIds([issueId]);
  const res = await api.asUser().requestJira(route`/rest/api/3/mypermissions?issueId=${issueId}&permissions=EDIT_ISSUES,BROWSE_PROJECTS`, { headers: { Accept: 'application/json' } });
  if (!res.ok) return false;
  const p = (await res.json())?.permissions ?? {};
  return !!(p.EDIT_ISSUES?.havePermission && p.BROWSE_PROJECTS?.havePermission);
}

/** Is the user a Jira administrator? @returns {Promise<boolean>} */
export async function asUserIsAdmin() {
  const res = await api.asUser().requestJira(route`/rest/api/3/mypermissions?permissions=ADMINISTER`, { headers: { Accept: 'application/json' } });
  if (!res.ok) return false;
  return !!(await res.json())?.permissions?.ADMINISTER?.havePermission;
}

/** Date fields named like a start date. */
export async function asUserDateFields() {
  const res = await api.asUser().requestJira(route`/rest/api/3/field`, { headers: { Accept: 'application/json' } });
  const fields = await json(res, 'FIELDS');
  return fields.filter((/** @type {any} */ f) => f?.schema?.type === 'date').map((/** @type {any} */ f) => ({ id: f.id, name: f.name }));
}

/** Sync as the app: current field values for these issues. @param {string[]} ids @param {string[]} extraFields */
export async function asAppReadIssues(ids, extraFields = []) {
  return readByIds(api.asApp(), ids, [...ISSUE_FIELDS, ...extraFields]);
}

/** Issue keys → ids, as the user (only issues they can view resolve). @param {string[]} keys */
export async function asUserResolveKeys(keys) {
  const clean = keys.filter((k) => /^[A-Z][A-Z0-9_]{0,19}-\d{1,9}$/.test(k)).slice(0, 50);
  if (!clean.length) return new Map();
  const res = await api.asUser().requestJira(route`/rest/api/3/search/jql`, {
    method: 'POST',
    headers: JSON_HEADERS,
    // Ask for a real field: an id-only search returns no `key` to match on.
    body: JSON.stringify({ jql: `key in (${clean.join(',')})`, fields: ['summary'], maxResults: 50 }),
  });
  if (res.status === 400) return new Map(); // JQL rejects keys that do not exist or are not visible
  const body = await json(res, 'SEARCH');
  return new Map((body.issues ?? []).map((/** @type {any} */ i) => [String(i.key), String(i.id)]));
}

/** S2 probe: HTTP status of a harmless as-user read (no data returned to callers). */
export async function asUserProbeStatus() {
  try {
    const res = await api.asUser().requestJira(route`/rest/api/3/mypermissions?permissions=BROWSE_PROJECTS`, { headers: { Accept: 'application/json' } });
    return res.status;
  } catch (e) {
    return `throw:${/** @type {any} */ (e)?.name ?? 'Error'}`;
  }
}

// ---- Write-back (as the user, A5) ----------------------------------------------------

/** Current values of these fields on one issue, read as the user. @param {string} issueId @param {string[]} fields */
export async function asUserReadFields(issueId, fields) {
  const [issue] = await readByIds(api.asUser(), [issueId], fields);
  if (!issue) throw new SourceError('NOT_FOUND', 404);
  return issue.fields ?? {};
}

/**
 * Edit fields as the user. Returns an outcome, never throws for HTTP results:
 * OK (204), NOT_EDITABLE (400: field not on the edit screen or invalid), FORBIDDEN, or AMBIGUOUS
 * (5xx, 429, network or timeout: the write may or may not have happened).
 * @param {string} issueId @param {Record<string, any>} fields
 */
export async function asUserEditFields(issueId, fields) {
  safeIds([issueId]);
  try {
    const res = await api.asUser().requestJira(route`/rest/api/3/issue/${issueId}`, { method: 'PUT', headers: JSON_HEADERS, body: JSON.stringify({ fields }) });
    if (res.status === 204 || res.ok) return 'OK';
    if (res.status === 400) return 'NOT_EDITABLE';
    if (res.status === 401 || res.status === 403 || res.status === 404) return 'FORBIDDEN';
    return 'AMBIGUOUS';
  } catch {
    return 'AMBIGUOUS';
  }
}

// ---- Notification comments (as the app; services/notify only) -----------------------

export const OUTBOX_PROPERTY = 'impasse.outbox';

/** The newest app-authored comments on an issue (ids and creation times only). @param {string} issueId */
export async function asAppListAppComments(issueId) {
  safeIds([issueId]);
  const res = await api.asApp().requestJira(route`/rest/api/3/issue/${issueId}/comment?orderBy=-created&maxResults=50`, { headers: { Accept: 'application/json' } });
  const body = await json(res, 'COMMENTS');
  return (body.comments ?? []).filter((/** @type {any} */ c) => c?.author?.accountType === 'app').map((/** @type {any} */ c) => ({ id: String(c.id), created: String(c.created ?? '') }));
}

/** The Impasse outbox marker on a comment, or null. @param {string} commentId */
export async function asAppCommentMarker(commentId) {
  safeIds([commentId]);
  const res = await api.asApp().requestJira(route`/rest/api/3/comment/${commentId}/properties/${OUTBOX_PROPERTY}`, { headers: { Accept: 'application/json' } });
  if (res.status === 404) return null;
  const body = await json(res, 'COMMENT_PROPERTY');
  return typeof body?.value?.id === 'string' ? body.value.id : null;
}

/** Post a comment as the app with the outbox marker. @param {string} issueId @param {any} adf @param {string} marker */
export async function asAppAddMarkedComment(issueId, adf, marker) {
  safeIds([issueId]);
  const res = await api.asApp().requestJira(route`/rest/api/3/issue/${issueId}/comment`, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({ body: adf, properties: [{ key: OUTBOX_PROPERTY, value: { id: marker } }] }),
  });
  const body = await json(res, 'ADD_COMMENT');
  return String(body.id);
}

/** Delete a comment the app authored (duplicate reconciliation). @param {string} issueId @param {string} commentId */
export async function asAppDeleteComment(issueId, commentId) {
  safeIds([issueId, commentId]);
  const res = await api.asApp().requestJira(route`/rest/api/3/issue/${issueId}/comment/${commentId}`, { method: 'DELETE' });
  return res.status === 204 || res.status === 404;
}

/** The most recently created issue the app can see (development harness only). */
export async function asAppNewestIssueId() {
  const res = await api.asApp().requestJira(route`/rest/api/3/search/jql`, {
    method: 'POST',
    headers: JSON_HEADERS,
    // A bounded clause is required by search/jql. Measured on the dev site (2026-12-16): `created >= -36500d`
    // returns 0 issues with HTTP 200 and no error, while -365d, -3650d and this absolute date return results.
    body: JSON.stringify({ jql: 'created >= "2000-01-01" ORDER BY created DESC', fields: ['id'], maxResults: 1 }),
  });
  const body = await json(res, 'SEARCH');
  return body.issues?.[0]?.id ? String(body.issues[0].id) : null;
}

/** The id of one issue by key, as the app (development harness only). Null if the app can't see it. @param {string} key */
export async function asAppIssueIdForKey(key) {
  if (!/^[A-Z][A-Z0-9_]{0,19}-\d{1,9}$/.test(key)) return null;
  const res = await api.asApp().requestJira(route`/rest/api/3/issue/${key}?fields=summary`, { headers: { Accept: 'application/json' } });
  if (res.status === 404 || res.status === 403 || res.status === 401) return null;
  const body = await json(res, 'ISSUE');
  return body?.id ? String(body.id) : null;
}

// ---- Source pickers for guided analysis creation (as the user; read-only) -------------

/** Projects the user can browse whose key or name matches. @param {string} query */
export async function asUserFindProjects(query) {
  const res = await api.asUser().requestJira(route`/rest/api/3/project/search?query=${query}&maxResults=20&orderBy=name&action=browse`, { headers: { Accept: 'application/json' } });
  const body = await json(res, 'PROJECTS');
  return (body.values ?? []).map((/** @type {any} */ p) => ({ key: String(p.key ?? ''), name: String(p.name ?? '') }));
}

/**
 * One issue by its exact key, read directly as the user; null when it does not exist or
 * the user can't open it. The suggestion endpoint below answers from a search index and
 * the user's history, so it can miss an issue that is plainly there.
 * @param {string} key
 */
export async function asUserIssueByKey(key) {
  if (!/^[A-Z][A-Z0-9_]{0,19}-\d{1,9}$/.test(key)) return null;
  const res = await api.asUser().requestJira(route`/rest/api/3/issue/${key}?fields=summary`, { headers: { Accept: 'application/json' } });
  if (res.status === 404 || res.status === 403) return null;
  const body = await json(res, 'ISSUE');
  return body?.key ? { key: String(body.key), summary: String(body.fields?.summary ?? '') } : null;
}

/** Issue picker suggestions (Jira applies the user's permissions). @param {string} query */
export async function asUserFindIssues(query) {
  const res = await api.asUser().requestJira(route`/rest/api/3/issue/picker?query=${query}&showSubTasks=true&showSubTaskParent=true`, { headers: { Accept: 'application/json' } });
  const body = await json(res, 'PICKER');
  const out = [];
  for (const section of body.sections ?? []) {
    for (const i of section.issues ?? []) out.push({ key: String(i.key ?? ''), summary: String(i.summaryText ?? '') });
  }
  return out;
}
