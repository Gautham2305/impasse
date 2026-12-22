// @ts-check
/**
 * Development-site helpers for live tests (dev harness only; the production
 * manifest has no harness function). App-side reads and test-data writes on the
 * development site. Every issue and page made here is labelled `impasse-test`
 * and titled "[Impasse test] …", except the fictional demo company's (label
 * `fictional-demo`, clean titles, and a first line that says it is fictional).
 * Logs carry ids, statuses and counts only.
 */
import api, { route } from '@forge/api';
import { json, JSON_HEADERS, safeIds, SourceError } from './http.js';

export const TEST_LABEL = 'impasse-test';
export const DEMO_LABEL = 'fictional-demo';

/** Raw call: status plus parsed body (never throws for HTTP errors). @param {Promise<any>} p */
async function raw(p) {
  try {
    const res = await p;
    let body = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    return { status: res.status, body };
  } catch (e) {
    return { status: 0, body: null, error: String(/** @type {any} */ (e)?.message ?? e).slice(0, 200) };
  }
}

/** Keys and shape only; error messages are Jira's own (they may echo the JQL, never issue content). @param {{status:number, body:any, error?:string}} r */
function shape(r) {
  const b = r.body ?? {};
  return {
    status: r.status,
    issues: Array.isArray(b.issues) ? b.issues.length : null,
    keys: b && typeof b === 'object' ? Object.keys(b).slice(0, 8) : [],
    isLast: b.isLast ?? null,
    nextPageToken: typeof b.nextPageToken === 'string',
    count: typeof b.count === 'number' ? b.count : null,
    errorMessages: Array.isArray(b.errorMessages) ? b.errorMessages.slice(0, 3).map((/** @type {any} */ m) => String(m).slice(0, 200)) : [],
    error: r.error ?? null,
  };
}

/**
 * Why did an app-side JQL search return nothing while a direct issue read worked?
 * Runs the same question several ways, as the app, and reports statuses and counts.
 * @param {string} key an issue the app can read directly
 */
export async function asAppSearchDiagnosis(key) {
  if (!/^[A-Z][A-Z0-9_]{0,19}-\d{1,9}$/.test(key)) throw new SourceError('INVALID_KEY', 400);
  const project = key.split('-')[0];
  const app = api.asApp();
  const post = (/** @type {any} */ body) => raw(app.requestJira(route`/rest/api/3/search/jql`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(body) }));
  const out = {};
  const direct = await raw(app.requestJira(route`/rest/api/3/issue/${key}?fields=created,project`, { headers: { Accept: 'application/json' } }));
  out.directRead = { status: direct.status, created: direct.body?.fields?.created ?? null, projectKey: direct.body?.fields?.project?.key ?? null };
  const cases = [
    ['key', { jql: `key = ${key}`, fields: ['id'], maxResults: 5 }],
    ['keyNoFields', { jql: `key = ${key}`, maxResults: 5 }],
    ['project', { jql: `project = ${project} ORDER BY created DESC`, fields: ['id'], maxResults: 5 }],
    ['original', { jql: 'created >= -36500d ORDER BY created DESC', fields: ['id'], maxResults: 1 }],
    ['last30d', { jql: 'created >= -30d ORDER BY created DESC', fields: ['id'], maxResults: 5 }],
    ['last365d', { jql: 'created >= -365d ORDER BY created DESC', fields: ['id'], maxResults: 1 }],
    ['last3650d', { jql: 'created >= -3650d ORDER BY created DESC', fields: ['id'], maxResults: 1 }],
    ['since2000', { jql: 'created >= "2000-01-01" ORDER BY created DESC', fields: ['id'], maxResults: 1 }],
    ['original36500dNoOrder', { jql: 'created >= -36500d', fields: ['id'], maxResults: 1 }],
    ['projectNoOrder', { jql: `project = ${project}`, fields: ['summary'], maxResults: 5 }],
  ];
  for (const [name, body] of cases) out[/** @type {string} */ (name)] = shape(await post(body));
  out.getForm = shape(await raw(app.requestJira(route`/rest/api/3/search/jql?jql=${`project = ${project}`}&maxResults=5&fields=id`, { headers: { Accept: 'application/json' } })));
  out.approximateCount = shape(await raw(app.requestJira(route`/rest/api/3/search/approximate-count`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ jql: `project = ${project}` }) })));
  out.idIn = direct.body?.id ? shape(await post({ jql: `id in (${String(direct.body.id)})`, fields: ['id'], maxResults: 5 })) : null;
  out.projectRead = { status: (await raw(app.requestJira(route`/rest/api/3/project/${project}`, { headers: { Accept: 'application/json' } }))).status };
  out.browsePermission = await raw(app.requestJira(route`/rest/api/3/mypermissions?projectKey=${project}&permissions=BROWSE_PROJECTS`, { headers: { Accept: 'application/json' } })).then((r) => ({ status: r.status, have: r.body?.permissions?.BROWSE_PROJECTS?.havePermission ?? null }));
  return out;
}


// ---- Jira test data (as the app; write:jira-work) ---------------------------------------

const ISSUE_FIELDS = ['summary', 'duedate', 'timeoriginalestimate', 'issuelinks', 'assignee', 'reporter', 'project', 'updated', 'status'];

/** App-side JQL search with the fields discovery maps (the discovery port in live tests). @param {string} jql @param {string[]} [extra] */
export async function asAppSearchIssues(jql, extra = []) {
  const out = [];
  let nextPageToken;
  do {
    const res = await api.asApp().requestJira(route`/rest/api/3/search/jql`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ jql, fields: [...ISSUE_FIELDS, ...extra], maxResults: 100, ...(nextPageToken ? { nextPageToken } : {}) }),
    });
    const body = await json(res, 'SEARCH');
    out.push(...(body.issues ?? []));
    nextPageToken = body.nextPageToken;
  } while (nextPageToken && out.length < 200);
  return out;
}

/** Issues by id with discovery fields, as the app (fallback when search is not usable). @param {string[]} ids */
export async function asAppIssuesById(ids) {
  const out = [];
  for (const id of safeIds(ids).slice(0, 50)) {
    const res = await api.asApp().requestJira(route`/rest/api/3/issue/${id}?fields=${ISSUE_FIELDS.join(',')}`, { headers: { Accept: 'application/json' } });
    if (res.status === 404) continue;
    out.push(await json(res, 'ISSUE'));
  }
  return out;
}

/** Date fields (for the start-date field id), as the app. */
export async function asAppDateFields() {
  const res = await api.asApp().requestJira(route`/rest/api/3/field`, { headers: { Accept: 'application/json' } });
  const fields = await json(res, 'FIELDS');
  return fields.filter((/** @type {any} */ f) => f?.schema?.type === 'date').map((/** @type {any} */ f) => ({ id: f.id, name: f.name }));
}

/** A standard issue type id for a project ("Task" if present). @param {string} projectKey */
async function taskTypeId(projectKey) {
  const res = await api.asApp().requestJira(route`/rest/api/3/issue/createmeta/${projectKey}/issuetypes?maxResults=50`, { headers: { Accept: 'application/json' } });
  const body = await json(res, 'CREATEMETA');
  const types = (body.issueTypes ?? body.values ?? []).filter((/** @type {any} */ t) => !t.subtask);
  const t = types.find((/** @type {any} */ x) => /^task$/i.test(x.name)) ?? types[0];
  if (!t) throw new SourceError('NO_ISSUE_TYPE', 400);
  return String(t.id);
}

/**
 * Create a labelled test issue. Returns {id, key} or {error} with Jira's field errors.
 * With `description` it is a demo item: labelled fictional-demo, title as given.
 * @param {{projectKey:string, summary:string, labels:string[], duedate?:string, estimateDays?:number, description?:string[]}} o
 */
export async function asAppCreateTestIssue(o) {
  const fields = {
    project: { key: o.projectKey },
    issuetype: { id: await taskTypeId(o.projectKey) },
    summary: (o.description ? o.summary : `[Impasse test] ${o.summary}`).slice(0, 250),
    labels: [o.description ? DEMO_LABEL : TEST_LABEL, ...o.labels],
    ...(o.description ? { description: { type: 'doc', version: 1, content: o.description.map((t) => ({ type: 'paragraph', content: [{ type: 'text', text: t }] })) } } : {}),
    ...(o.duedate ? { duedate: o.duedate } : {}),
    ...(o.estimateDays ? { timetracking: { originalEstimate: `${o.estimateDays * 8}h` } } : {}),
  };
  const res = await api.asApp().requestJira(route`/rest/api/3/issue`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ fields }) });
  let body = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  if (res.status !== 201) return { error: { status: res.status, errors: body?.errors ?? null, errorMessages: body?.errorMessages ?? [] } };
  const key = String(body.key);
  // A project default assignee would make someone else the owner of the test commitments (and notify
  // them). Undo it: test issues stay unassigned, owned by their reporter (the app).
  const got = await api.asApp().requestJira(route`/rest/api/3/issue/${key}?fields=assignee`, { headers: { Accept: 'application/json' } });
  const autoAssigned = !!(await json(got, 'ISSUE')).fields?.assignee;
  let unassign = null;
  if (autoAssigned) {
    const u = await api.asApp().requestJira(route`/rest/api/3/issue/${key}/assignee`, { method: 'PUT', headers: JSON_HEADERS, body: JSON.stringify({ accountId: null }) });
    unassign = u.status;
    if (u.status !== 204) return { id: String(body.id), key, error: { status: u.status, reason: 'COULD_NOT_UNASSIGN' } };
  }
  return { id: String(body.id), key, autoAssigned, unassign };
}

/** "A blocks B", verified by reading A's links back. @param {string} blockerKey @param {string} blockedKey */
export async function asAppLinkBlocks(blockerKey, blockedKey) {
  const create = (/** @type {string} */ inward, /** @type {string} */ outward) =>
    api.asApp().requestJira(route`/rest/api/3/issueLink`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ type: { name: 'Blocks' }, inwardIssue: { key: inward }, outwardIssue: { key: outward } }) });
  const linksOf = async () => {
    const res = await api.asApp().requestJira(route`/rest/api/3/issue/${blockerKey}?fields=issuelinks`, { headers: { Accept: 'application/json' } });
    return (await json(res, 'ISSUE')).fields?.issuelinks ?? [];
  };
  const isRight = (/** @type {any[]} */ links) => links.find((l) => /blocks/i.test(l?.type?.name ?? '') && l.outwardIssue?.key === blockedKey);
  const isWrong = (/** @type {any[]} */ links) => links.find((l) => /blocks/i.test(l?.type?.name ?? '') && l.inwardIssue?.key === blockedKey);
  const r1 = await create(blockedKey, blockerKey);
  if (r1.status !== 201) return { error: { status: r1.status } };
  let links = await linksOf();
  let ok = isRight(links);
  let orientation = 'inward=blocked,outward=blocker';
  if (!ok) {
    const wrong = isWrong(links);
    if (wrong) await api.asApp().requestJira(route`/rest/api/3/issueLink/${String(wrong.id)}`, { method: 'DELETE' });
    const r2 = await create(blockerKey, blockedKey);
    if (r2.status !== 201) return { error: { status: r2.status } };
    links = await linksOf();
    ok = isRight(links);
    orientation = 'inward=blocker,outward=blocked';
  }
  return ok ? { linkId: String(ok.id), orientation } : { error: { status: 0, reason: 'LINK_DIRECTION_UNVERIFIED' } };
}

/** Edit fields of a test issue (source change for revalidation). @param {string} key @param {Record<string, any>} fields */
export async function asAppEditTestIssue(key, fields) {
  const res = await api.asApp().requestJira(route`/rest/api/3/issue/${key}`, { method: 'PUT', headers: JSON_HEADERS, body: JSON.stringify({ fields }) });
  return res.status;
}

/** Current values of some fields of a test issue (read only). @param {string} id @param {string[]} fields */
export async function asAppReadFields(id, fields) {
  const res = await api.asApp().requestJira(route`/rest/api/3/issue/${id}?fields=${fields.join(',')}`, { headers: { Accept: 'application/json' } });
  return (await json(res, 'FIELDS')).fields ?? {};
}

/** Assign a test issue. @param {string} key @param {string} accountId */
export async function asAppAssign(key, accountId) {
  const res = await api.asApp().requestJira(route`/rest/api/3/issue/${key}/assignee`, { method: 'PUT', headers: JSON_HEADERS, body: JSON.stringify({ accountId }) });
  return res.status;
}

/** Project type of a project (read only): {style, simplified}. @param {string} key */
export async function asAppProjectStyle(key) {
  const res = await api.asApp().requestJira(route`/rest/api/3/project/${key}`, { headers: { Accept: 'application/json' } });
  const p = await json(res, 'PROJECT');
  return { style: String(p.style ?? ''), simplified: p.simplified === true, projectTypeKey: String(p.projectTypeKey ?? '') };
}

/** Projects the app can see, and whether it may create items there (read only). */
export async function asAppProjects() {
  const res = await api.asApp().requestJira(route`/rest/api/3/project/search?maxResults=50`, { headers: { Accept: 'application/json' } });
  const out = [];
  for (const p of (await json(res, 'PROJECTS')).values ?? []) {
    const m = await api.asApp().requestJira(route`/rest/api/3/mypermissions?projectKey=${String(p.key)}&permissions=CREATE_ISSUES,LINK_ISSUES`, { headers: { Accept: 'application/json' } });
    const have = m.ok ? (await m.json()).permissions ?? {} : {};
    out.push({ key: String(p.key), name: String(p.name), type: String(p.projectTypeKey ?? ''), private: p.isPrivate === true, create: have.CREATE_ISSUES?.havePermission === true, link: have.LINK_ISSUES?.havePermission === true });
  }
  return out;
}

/** Ids of the most recently modified current pages the app can read (read only). @param {number} limit */
export async function asAppRecentPageIds(limit) {
  const res = await api.asApp().requestConfluence(route`/wiki/api/v2/pages?limit=${String(Math.min(50, limit))}&sort=-modified-date&status=current`, { headers: { Accept: 'application/json' } });
  const body = await json(res, 'PAGES');
  return (body.results ?? []).map((/** @type {any} */ x) => String(x.id));
}

/** Transitions offered on a test issue: [{id, to, category}]. @param {string} key */
export async function asAppTransitions(key) {
  const res = await api.asApp().requestJira(route`/rest/api/3/issue/${key}/transitions`, { headers: { Accept: 'application/json' } });
  const body = await json(res, 'TRANSITIONS');
  return (body.transitions ?? []).map((/** @type {any} */ t) => ({ id: String(t.id), to: String(t.to?.name ?? ''), category: String(t.to?.statusCategory?.key ?? '') }));
}

/** Move a test issue through one transition. @param {string} key @param {string} transitionId */
export async function asAppTransition(key, transitionId) {
  const res = await api.asApp().requestJira(route`/rest/api/3/issue/${key}/transitions`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ transition: { id: transitionId } }) });
  return res.status;
}

/** Status of a test issue and whether the app's own account may edit it (Jira's answer). @param {string} key */
export async function asAppEditState(key) {
  const res = await api.asApp().requestJira(route`/rest/api/3/issue/${key}?fields=status`, { headers: { Accept: 'application/json' } });
  const issue = await json(res, 'ISSUE');
  const f = issue.fields ?? {};
  const id = String(issue.id ?? '');
  const p = await api.asApp().requestJira(route`/rest/api/3/mypermissions?issueId=${id}&permissions=EDIT_ISSUES,BROWSE_PROJECTS`, { headers: { Accept: 'application/json' } });
  const perms = (await json(p, 'PERMISSIONS')).permissions ?? {};
  return { status: String(f.status?.name ?? ''), category: String(f.status?.statusCategory?.key ?? ''), canEdit: perms.EDIT_ISSUES?.havePermission === true, canBrowse: perms.BROWSE_PROJECTS?.havePermission === true };
}

/** Creator and reporter account ids of an issue (never logged). @param {string} key */
export async function asAppPeopleOf(key) {
  const res = await api.asApp().requestJira(route`/rest/api/3/issue/${key}?fields=creator,reporter,assignee,timetracking,duedate`, { headers: { Accept: 'application/json' } });
  const f = (await json(res, 'ISSUE')).fields ?? {};
  return {
    assignee: f.assignee?.accountId ?? null,
    creator: f.creator?.accountId ?? null, creatorType: f.creator?.accountType ?? null,
    reporter: f.reporter?.accountId ?? null, reporterType: f.reporter?.accountType ?? null,
    estimateSeconds: f.timetracking?.originalEstimateSeconds ?? null, duedate: f.duedate ?? null,
  };
}

/** History of one field of a test issue, oldest first (read only). @param {string} key @param {string} field */
export async function asAppFieldHistory(key, field) {
  const res = await api.asApp().requestJira(route`/rest/api/3/issue/${key}/changelog?maxResults=100`, { headers: { Accept: 'application/json' } });
  const body = await json(res, 'CHANGELOG');
  return (body.values ?? []).flatMap((/** @type {any} */ h) =>
    (h.items ?? []).filter((/** @type {any} */ i) => i.field === field).map((/** @type {any} */ i) => ({ at: h.created, from: i.from ?? null, to: i.to ?? null, authorId: h.author?.accountId ?? null, authorType: h.author?.accountType ?? null })));
}

// Confluence test data: needs the development-only scopes write:page:confluence and
// read:space:confluence (gen-manifest --confluence-test-data). Never in production.
// ---- Confluence test data (as the app; development-only scopes write:page:confluence, read:space:confluence) ----

/** The first current global space the app can see: {id, key}. */
export async function asAppTestSpace() {
  const res = await api.asApp().requestConfluence(route`/wiki/api/v2/spaces?type=global&status=current&limit=5`, { headers: { Accept: 'application/json' } });
  const body = await json(res, 'SPACES');
  const s = (body.results ?? [])[0];
  return s ? { id: String(s.id), key: String(s.key) } : null;
}

const esc = (/** @type {string} */ s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** A current space the app can see whose name contains `text`: {id, key} or null. @param {string} text */
export async function asAppSpaceNamed(text) {
  const res = await api.asApp().requestConfluence(route`/wiki/api/v2/spaces?status=current&limit=100`, { headers: { Accept: 'application/json' } });
  const body = await json(res, 'SPACES');
  const s = (body.results ?? []).find((/** @type {any} */ x) => String(x.name).toLowerCase().includes(text.toLowerCase()));
  return s ? { id: String(s.id), key: String(s.key) } : null;
}

/** Create a labelled test page from plain paragraphs. @param {string} spaceId @param {string} title @param {string[]} paragraphs */
export async function asAppCreateTestPage(spaceId, title, paragraphs) {
  const res = await api.asApp().requestConfluence(route`/wiki/api/v2/pages`, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({ spaceId, status: 'current', title: `[Impasse test] ${title}`.slice(0, 255), body: { representation: 'storage', value: paragraphs.map((p) => `<p>${esc(p)}</p>`).join('') } }),
  });
  let body = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  if (res.status !== 200 && res.status !== 201) return { error: { status: res.status, message: String(body?.errors?.[0]?.title ?? body?.message ?? '').slice(0, 200) } };
  return { id: String(body.id), version: Number(body.version?.number ?? 1), ownerId: body.ownerId ?? body.authorId ?? null };
}

/** Create a page of the fictional demo company. @param {string} spaceId @param {string} title @param {{h?:string, p?:string}[]} blocks */
export async function asAppCreateDemoPage(spaceId, title, blocks) {
  const value = blocks.map((b) => (b.h ? `<h2>${esc(b.h)}</h2>` : `<p>${esc(b.p ?? '')}</p>`)).join('');
  const res = await api.asApp().requestConfluence(route`/wiki/api/v2/pages`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ spaceId, status: 'current', title, body: { representation: 'storage', value } }) });
  const body = await res.json().catch(() => null);
  if (res.status !== 200 && res.status !== 201) return { error: { status: res.status, message: String(body?.errors?.[0]?.title ?? body?.message ?? '').slice(0, 200) } };
  return { id: String(body.id) };
}

/** Hand a page the app itself owns to another account; body unchanged. @param {string} pageId @param {string} accountId */
export async function asAppGivePage(pageId, accountId) {
  const got = await api.asApp().requestConfluence(route`/wiki/api/v2/pages/${pageId}?body-format=storage`, { headers: { Accept: 'application/json' } });
  const page = await json(got, 'PAGE');
  if (page.ownerId === accountId) return { status: 200, owned: true };
  if (page.ownerId !== page.authorId) return { status: 0, owned: false }; // already handed over: leave it alone
  const res = await api.asApp().requestConfluence(route`/wiki/api/v2/pages/${pageId}`, {
    method: 'PUT',
    headers: JSON_HEADERS,
    body: JSON.stringify({ id: String(pageId), status: 'current', title: page.title, ownerId: accountId, version: { number: Number(page.version.number) + 1 }, body: { representation: 'storage', value: page.body.storage.value } }),
  });
  const after = await json(await api.asApp().requestConfluence(route`/wiki/api/v2/pages/${pageId}`, { headers: { Accept: 'application/json' } }), 'PAGE');
  return { status: res.status, owned: after.ownerId === accountId };
}

/** Replace the body of a test page this harness created (source change for L11). @param {string} pageId @param {string[]} paragraphs */
export async function asAppUpdateTestPage(pageId, paragraphs) {
  const got = await api.asApp().requestConfluence(route`/wiki/api/v2/pages/${pageId}`, { headers: { Accept: 'application/json' } });
  const page = await json(got, 'PAGE');
  if (!String(page.title).startsWith('[Impasse test]')) return { status: 0, reason: 'NOT_A_TEST_PAGE' };
  const res = await api.asApp().requestConfluence(route`/wiki/api/v2/pages/${pageId}`, {
    method: 'PUT',
    headers: JSON_HEADERS,
    body: JSON.stringify({ id: String(pageId), status: 'current', title: page.title, version: { number: Number(page.version.number) + 1 }, body: { representation: 'storage', value: paragraphs.map((p) => `<p>${esc(p)}</p>`).join('') } }),
  });
  return { status: res.status };
}
