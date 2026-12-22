// Source pickers for guided creation, and the homepage's list of analyses.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findProjects, findIssues, findPages, pageTitles } from '../src/services/pickers.js';
import { analysesOverview } from '../src/services/status.js';
import { ImpasseError } from '../src/store/errors.js';
import { world, seedAtlas } from './support.js';

const page = (id, title) => ({ id, title, spaceId: '1' });
const port = (o = {}) => ({
  findProjects: async () => [{ key: 'PLAT', name: 'Platform' }, { key: 'bad key', name: 'x' }],
  findIssues: async () => [{ key: 'PLAT-1', summary: 'A'.repeat(300) }, { key: 'PLAT-1', summary: 'dup' }, { key: 'nope', summary: 'x' }],
  issueByKey: async () => null,
  pagesTitled: async () => [page('11', 'Legal review policy')],
  recentPages: async () => [page('11', 'Legal review policy'), page('12', 'Atlas launch plan'), page('13', 'Holiday rota'), page('x', 'Legal bad id')],
  pageTitles: async (ids) => ids.filter((i) => i !== '99').map((i) => page(i, `Page ${i}`)),
  ...o,
});

test('project and work-item pickers keep only valid keys, without duplicates', async () => {
  assert.deepEqual(await findProjects(port(), 'pl'), [{ key: 'PLAT', name: 'Platform' }]);
  const issues = await findIssues(port(), 'plat');
  assert.deepEqual(issues.map((i) => i.key), ['PLAT-1']);
  assert.equal(issues[0].summary.length, 200);
  assert.deepEqual(await findIssues(port(), 'p'), [], 'one character is not a search');
});

test('a complete key is read directly, so an issue the suggestion index misses is still found', async () => {
  const asked = [];
  const direct = port({ findIssues: async () => [], issueByKey: async (k) => { asked.push(k); return { key: k, summary: 'Release' }; } });
  assert.deepEqual(await findIssues(direct, ' plat-33542 '), [{ key: 'PLAT-33542', summary: 'Release' }]);
  assert.deepEqual((await findIssues(direct, 'https://x.atlassian.net/browse/PLAT-33543')).map((i) => i.key), ['PLAT-33543']);
  await findIssues(direct, 'PLAT-');
  assert.deepEqual(asked, ['PLAT-33542', 'PLAT-33543'], 'partial keys are not looked up');
  // First, and once, when the suggestions have it too.
  const both = port({ findIssues: async () => [{ key: 'PLAT-335', summary: 'x' }, { key: 'PLAT-3', summary: 'Three' }], issueByKey: async () => ({ key: 'PLAT-3', summary: 'Three' }) });
  assert.deepEqual((await findIssues(both, 'PLAT-3')).map((i) => i.key), ['PLAT-3', 'PLAT-335']);
  // Not viewable: indistinguishable from not existing.
  assert.deepEqual(await findIssues(port({ findIssues: async () => [] }), 'LEGAL-1'), []);
});

test('a failed source read is an error, never an empty result; consent errors pass through', async () => {
  const boom = async () => { throw Object.assign(new Error('x'), { code: 'HTTP_PICKER', status: 500 }); };
  const consent = async () => { throw Object.assign(new Error('c'), { name: 'NEEDS_AUTHENTICATION_ERR' }); };
  await assert.rejects(findIssues(port({ findIssues: boom }), 'PLAT-1'), (e) => e instanceof ImpasseError && e.code === 'SOURCE_UNAVAILABLE');
  await assert.rejects(findIssues(port({ findIssues: async () => [], issueByKey: boom }), 'PLAT-1'), (e) => e.code === 'SOURCE_UNAVAILABLE');
  await assert.rejects(findProjects(port({ findProjects: boom }), 'pl'), (e) => e.code === 'SOURCE_UNAVAILABLE');
  await assert.rejects(findProjects(port({ findProjects: async () => { throw Object.assign(new Error('x'), { code: 'RATE_LIMITED' }); } }), 'pl'), (e) => e.code === 'RATE_LIMITED');
  // One of the two answering is enough.
  assert.deepEqual((await findIssues(port({ findIssues: boom, issueByKey: async () => ({ key: 'PLAT-1', summary: 'One' }) }), 'PLAT-1')).map((i) => i.key), ['PLAT-1']);
  for (const p of [findIssues(port({ issueByKey: consent }), 'PLAT-1'), findProjects(port({ findProjects: consent }), 'pl'), findPages(port({ recentPages: consent }), 'x'), pageTitles(port({ pageTitles: consent }), ['11'])]) {
    await assert.rejects(p, (e) => e.name === 'NEEDS_AUTHENTICATION_ERR');
  }
});

test('queries are bounded and cleaned', async () => {
  await assert.rejects(findProjects(port(), 'x'.repeat(81)), (e) => e instanceof ImpasseError && e.code === 'INVALID_INPUT');
  let seen = null;
  await findProjects(port({ findProjects: async (q) => { seen = q; return []; } }), ' pl\u0000at ');
  assert.equal(seen, 'pl at');
});

test('page search merges exact titles with matching recent pages, and says when Confluence is unavailable', async () => {
  const r = await findPages(port(), 'legal');
  assert.equal(r.available, true);
  assert.deepEqual(r.pages.map((p) => p.id), ['11']);
  assert.deepEqual((await findPages(port(), '')).pages.map((p) => p.id), ['11', '12', '13']);
  const down = await findPages(port({ recentPages: async () => { throw new Error('not installed'); } }), 'legal');
  assert.deepEqual(down, { available: false, pages: [] });
});

test('pasted page ids resolve only to pages the user can view', async () => {
  assert.deepEqual((await pageTitles(port(), ['11', '99', 'abc'])).map((p) => p.id), ['11']);
  assert.deepEqual(await pageTitles(port(), 'not a list'), []);
  // A failed read says so: an empty answer would read as "you can't view it".
  await assert.rejects(pageTitles(port({ pageTitles: async () => { throw new Error('down'); } }), ['11']), (e) => e.code === 'SOURCE_UNAVAILABLE');
});

test('the homepage list carries names and ownership, never account ids', async () => {
  const w = world();
  await seedAtlas(w);
  const { addToIndex } = await import('../src/services/discover.js');
  await addToIndex(w.store, 'scope:atlas');
  // The sample analysis is owned by sample-sales.
  const mine = await analysesOverview(w.deps('sample-sales'), 'sample-sales');
  const theirs = await analysesOverview(w.deps('sample-legal'), 'sample-legal');
  assert.deepEqual(mine.map((a) => [a.id, a.name, a.yours]), [['scope:atlas', 'Atlas launch', true]]);
  assert.deepEqual(theirs.map((a) => a.yours), [false]);
  for (const row of [...mine, ...theirs]) {
    assert.deepEqual(Object.keys(row).sort(), ['createdAt', 'id', 'name', 'pageCount', 'projects', 'yours']);
  }
  assert.ok(!JSON.stringify(theirs).includes('sample-sales'), 'the creator is not named to others');
});
