// @ts-check
/**
 * Jira REST adapter. asUser* calls run with the invoking user's permissions
 * (Jira enforces project permissions and issue security). asApp* calls are
 * allowed only from services/sync, services/fingerprint and services/notify
 * (enforced by test/boundaries.test.js).
 */
import api, { route } from '@forge/api';
import { json, JSON_HEADERS, safeIds } from './http.js';

const ISSUE_FIELDS = ['summary', 'duedate', 'timeoriginalestimate', 'issuelinks', 'assignee', 'reporter', 'project', 'updated', 'status'];

/** @param {any} requester @param {string[]} ids @param {string[]} fields */
async function searchByIds(requester, ids, fields) {
  const clean = safeIds(ids);
  if (clean.length === 0) return [];
  const out = [];
  let nextPageToken;
  do {
    const res = await requester.requestJira(route`/rest/api/3/search/jql`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ jql: `id in (${clean.join(',')})`, fields, maxResults: 100, ...(nextPageToken ? { nextPageToken } : {}) }),
    });
    const body = await json(res, 'SEARCH');
    out.push(...(body.issues ?? []));
    nextPageToken = body.nextPageToken;
  } while (nextPageToken);
  return out;
}

/** Visibility oracle backend: which of these issue ids can the user see? @param {string[]} ids */
export async function asUserVisibleIssues(ids) {
  const issues = await searchByIds(api.asUser(), ids, ['id']);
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
  return searchByIds(api.asApp(), ids, [...ISSUE_FIELDS, ...extraFields]);
}

/** Issue keys → ids, as the user (only issues they can view resolve). @param {string[]} keys */
export async function asUserResolveKeys(keys) {
  const clean = keys.filter((k) => /^[A-Z][A-Z0-9_]{0,19}-\d{1,9}$/.test(k)).slice(0, 50);
  if (!clean.length) return new Map();
  const res = await api.asUser().requestJira(route`/rest/api/3/search/jql`, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({ jql: `key in (${clean.join(',')})`, fields: ['id'], maxResults: 50 }),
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
