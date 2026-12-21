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
  assert.deepEqual(await pageTitles(port({ pageTitles: async () => { throw new Error('down'); } }), ['11']), []);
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
