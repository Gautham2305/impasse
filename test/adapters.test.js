// The product adapters with @forge/api replaced by a scripted double: which
// principal each call uses, what reaches JQL, and how HTTP results are read.
// This checks our request and response handling, not the products' behaviour.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';

/** @type {{as:string, product:string, path:string, method:string, body:any}[]} */
let calls = [];
/** @type {(c:any)=>{status?:number, body?:any, throws?:boolean}} */
let script = () => ({ status: 200, body: {} });
const requester = (as) => {
  const run = (product) => async (path, init = {}) => {
    const c = { as, product, path, method: init.method ?? 'GET', body: init.body ? JSON.parse(init.body) : null };
    calls.push(c);
    const r = script(c);
    if (r.throws) throw new Error('timeout');
    const status = r.status ?? 200;
    return { status, ok: status >= 200 && status < 300, json: async () => r.body ?? {} };
  };
  return { requestJira: run('jira'), requestConfluence: run('confluence') };
};
mock.module('@forge/api', {
  defaultExport: { asUser: () => requester('user'), asApp: () => requester('app') },
  namedExports: { route: (strings, ...values) => strings.reduce((out, s, i) => out + s + (i < values.length ? encodeURIComponent(values[i]) : ''), '') },
});
const jira = await import('../src/adapters/jira.js');
const confluence = await import('../src/adapters/confluence.js');
const { json, safeIds } = await import('../src/adapters/http.js');
const { liveBackend } = await import('../src/authz/live.js');
const { createOracle } = await import('../src/authz/oracle.js');

const reset = (fn) => { calls = []; script = fn ?? (() => ({ status: 200, body: {} })); };

test('nothing but numeric ids reaches JQL or a path; a bad id sends no request', async () => {
  reset();
  for (const bad of ['1) OR project = SECRET', '1,2', '', '-1', 'PLAT-1', '1'.repeat(19)]) {
    await assert.rejects(jira.asUserVisibleIssues(['10', bad]), (e) => e.code === 'INVALID_ID', bad);
    await assert.rejects(jira.asUserEditFields(bad, {}), (e) => e.code === 'INVALID_ID', bad);
    await assert.rejects(jira.asUserCanEditIssue(bad), (e) => e.code === 'INVALID_ID', bad);
    await assert.rejects(jira.asAppDeleteComment('10', bad), (e) => e.code === 'INVALID_ID', bad);
  }
  assert.equal(calls.length, 0);
  assert.deepEqual(safeIds(['1', '22']), ['1', '22']);
  await confluence.asUserVisiblePages(['5', '5&id=6', '../spaces']);
  assert.equal(calls.length, 1);
  assert.match(calls[0].path, /id=5&limit=250$/);
});

test('issue keys are filtered before JQL, and a 400 from Jira resolves nothing', async () => {
  reset(() => ({ status: 200, body: { issues: [{ key: 'PLAT-1', id: 901 }] } }));
  const m = await jira.asUserResolveKeys(['PLAT-1', 'plat-2', 'PLAT-3) OR 1=1']);
  assert.deepEqual([...m], [['PLAT-1', '901']]);
  assert.equal(calls[0].body.jql, 'key in (PLAT-1)');
  reset(() => ({ status: 400 }));
  assert.equal((await jira.asUserResolveKeys(['PLAT-1'])).size, 0);
  reset();
  assert.equal((await jira.asUserResolveKeys(['nope'])).size, 0);
  assert.equal(calls.length, 0);
});

test('visibility and discovery run as the user; visibility is asked in bounded bulk reads', async () => {
  // Bulk fetch leaves out what the user cannot see; it does not reject the request.
  reset((c) => ({ status: 200, body: { issues: c.body.issueIdsOrKeys.filter((id) => id !== '2').map((id) => ({ id })), issueErrors: [] } }));
  const ids = Array.from({ length: 101 }, (_, i) => String(i + 1));
  assert.equal((await jira.asUserVisibleIssues(ids)).has('2'), false);
  assert.deepEqual(calls.map((c) => [c.as, c.path, c.body.issueIdsOrKeys.length]), [['user', '/rest/api/3/issue/bulkfetch', 100], ['user', '/rest/api/3/issue/bulkfetch', 1]]);
  reset(() => ({ status: 200, body: { issues: [], issueErrors: [{ id: '1', errorMessage: 'try again' }] } }));
  await assert.rejects(jira.asUserVisibleIssues(['1']), (e) => e.status === 503, 'a partial answer is not an answer');
  reset(() => ({ status: 200, body: { issues: [{ id: 1 }, { id: 2 }], nextPageToken: 't' } }));
  assert.equal((await jira.asUserSearch('project = X', [], 3)).length, 3, 'capped at max');
  assert.equal(calls.length, 2, 'stops paging once the cap is reached');
});

test('app reads use the app principal; user reads never do', async () => {
  reset(() => ({ status: 200, body: { issues: [], id: 1, version: { number: 2 } } }));
  await jira.asAppReadIssues(['1']);
  await confluence.asAppReadPages(['5']);
  assert.deepEqual([...new Set(calls.map((c) => c.as))], ['app']);
  reset(() => ({ status: 200, body: { issues: [], id: 1 } }));
  await confluence.asUserReadPages(['5']);
  await jira.asUserDateFields().catch(() => {});
  assert.deepEqual([...new Set(calls.map((c) => c.as))], ['user']);
});

test('HTTP status becomes a source error code', async () => {
  for (const [status, code] of [[404, 'NOT_FOUND'], [410, 'NOT_FOUND'], [401, 'FORBIDDEN'], [403, 'FORBIDDEN'], [429, 'RATE_LIMITED'], [500, 'HTTP_SEARCH']]) {
    await assert.rejects(json({ status, ok: false }, 'SEARCH'), (e) => e.code === code && e.status === status, String(status));
  }
});

test('write-back outcome: only a definite refusal is final; anything else is ambiguous (A5)', async () => {
  const want = [[204, 'OK'], [200, 'OK'], [400, 'NOT_EDITABLE'], [401, 'FORBIDDEN'], [403, 'FORBIDDEN'], [404, 'FORBIDDEN'], [409, 'AMBIGUOUS'], [429, 'AMBIGUOUS'], [500, 'AMBIGUOUS'], [503, 'AMBIGUOUS']];
  for (const [status, outcome] of want) {
    reset(() => ({ status }));
    assert.equal(await jira.asUserEditFields('10', { duedate: '2027-01-01' }), outcome, String(status));
    assert.deepEqual([calls[0].as, calls[0].method], ['user', 'PUT']);
  }
  reset(() => ({ throws: true }));
  assert.equal(await jira.asUserEditFields('10', {}), 'AMBIGUOUS');
  assert.equal(calls.length, 1, 'never retried blindly');
});

test('permission checks fail closed', async () => {
  const perms = (p) => () => ({ status: 200, body: { permissions: Object.fromEntries(p.map((k) => [k, { havePermission: true }])) } });
  reset(perms(['EDIT_ISSUES', 'BROWSE_PROJECTS']));
  assert.equal(await jira.asUserCanEditIssue('10'), true);
  for (const only of [['EDIT_ISSUES'], ['BROWSE_PROJECTS'], []]) {
    reset(perms(only));
    assert.equal(await jira.asUserCanEditIssue('10'), false, only.join());
  }
  reset(perms(['ADMINISTER']));
  assert.equal(await jira.asUserIsAdmin(), true);
  reset(() => ({ status: 500 }));
  assert.equal(await jira.asUserCanEditIssue('10'), false);
  assert.equal(await jira.asUserIsAdmin(), false);
  assert.equal((await jira.asUserBrowsableProjects(['PLAT'])).size, 0);
  reset(perms(['BROWSE_PROJECTS']));
  assert.deepEqual([...(await jira.asUserBrowsableProjects(['PLAT', 'x y', 'ENG)']))], ['PLAT']);
  assert.equal(calls.length, 1, 'invalid keys are never sent');
});

test('reading fields of an issue the user cannot see is NOT_FOUND', async () => {
  reset(() => ({ status: 200, body: { issues: [] } }));
  await assert.rejects(jira.asUserReadFields('10', ['duedate']), (e) => e.code === 'NOT_FOUND');
});

test('page reading: owner falls back to author, unreadable ADF is null, visibility is asked in chunks', async () => {
  reset(() => ({ status: 200, body: { id: 5, title: 'P', authorId: 'author', body: { atlas_doc_format: { value: '{not json' } } } }));
  const [p] = await confluence.asUserReadPages(['5']);
  assert.deepEqual([p.id, p.ownerId, p.adf, p.status, p.version], ['5', 'author', null, 'current', 0]);
  reset(() => ({ status: 200, body: { results: [{ id: 7 }] } }));
  const ids = Array.from({ length: 251 }, (_, i) => String(i + 1));
  assert.deepEqual([...(await confluence.asUserVisiblePages(ids))], ['7']);
  assert.equal(calls.length, 2);
});

test('the notification helpers only reconcile app comments carrying the outbox marker', async () => {
  reset(() => ({ status: 200, body: { comments: [{ id: 1, author: { accountType: 'app' }, created: 'a' }, { id: 2, author: { accountType: 'atlassian' } }] } }));
  assert.deepEqual(await jira.asAppListAppComments('10'), [{ id: '1', created: 'a' }]);
  reset(() => ({ status: 404 }));
  assert.equal(await jira.asAppCommentMarker('1'), null);
  assert.equal(await jira.asAppDeleteComment('10', '1'), true, 'already gone counts as deleted');
  assert.equal(await jira.asAppIssueIdForKey('PLAT-1'), null);
  assert.equal(await jira.asAppIssueIdForKey('not a key'), null);
  reset(() => ({ status: 201, body: { id: 33 } }));
  assert.equal(await jira.asAppAddMarkedComment('10', { type: 'doc' }, 'm1'), '33');
  assert.deepEqual(calls[0].body.properties, [{ key: jira.OUTBOX_PROPERTY, value: { id: 'm1' } }]);
});

test('the live oracle answers only for the invoking user, and errors mean not visible', async () => {
  reset(() => ({ status: 200, body: { issues: [{ id: 1 }] } }));
  const oracle = createOracle(liveBackend('me'));
  assert.deepEqual([...(await oracle.visible('me', ['i:1']))], ['i:1']);
  assert.equal((await oracle.visible('someone-else', ['i:1'])).size, 0);
  assert.equal(oracle.errors, 1);
  assert.equal(calls.length, 1, 'no request is made on behalf of another account');
  reset(() => ({ status: 503 }));
  const down = createOracle(liveBackend('me'));
  assert.equal((await down.visible('me', ['i:1', 'p:2', 'x:3'])).size, 0);
  assert.equal(down.errors, 2);
});
