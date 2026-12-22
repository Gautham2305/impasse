// The Atlas 2.0 demo fixture (handlers/harness-live.js) on a simulated site. Logic check
// only; the live run is recorded separately in docs/VERIFICATION.md.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryStore } from '../src/store/memory.js';
import { atlasPrepare, deptChange } from '../src/handlers/harness-live.js';
import { readHead } from '../src/store/ledger.js';
import { fakeSite } from './l13-harness.test.js';

const A = 'account-a-0001';
const B = 'account-b-0001';

export function demoSite() {
  const site = fakeSite({ searchLagCalls: 1 });
  const made = { issues: 0, pages: 0 };
  const createIssue = site.createIssue;
  site.createIssue = async (f) => {
    made.issues++;
    const r = await createIssue(f);
    site.issues.get(r.key).fields.summary = f.summary;
    return r;
  };
  const editIssue = site.editIssue;
  site.editIssue = async (key, f) => {
    if (f.customfield_1) site.issues.get(key).fields.customfield_1 = f.customfield_1;
    return editIssue(key, f);
  };
  site.dateFields = async () => [{ id: 'customfield_1', name: 'Start date' }];
  site.createDemoPage = async (space, title, blocks) => {
    made.pages++;
    return site.createPage(space, title, blocks.map((b) => b.h ?? b.p));
  };
  site.givePage = async (id, who) => {
    const p = site.pages.get(id);
    p.ownerId = who;
    p.version += 1; // as Confluence does
    return { status: 200, owned: true };
  };
  return { site, made };
}
export const opts = (site, mode, take = 'a') => ({ take, mode, projectKey: 'PLAT', a: A, b: B, site, sleep: async () => {}, searchWaitMs: 20_000 });
const failed = (r) => JSON.stringify(r.steps.filter((s) => !s.ok));

test('sources: expected figures hold, the ledger is untouched, a repeat creates nothing', async () => {
  const { site, made } = demoSite();
  const store = createMemoryStore();
  const r = await atlasPrepare(store, opts(site, 'sources'));
  assert.equal(r.ok, true, failed(r));
  assert.equal((await readHead(store)).commitments.length, 0, 'people record the analysis, not the fixture');
  const again = await atlasPrepare(store, opts(site, 'sources'));
  assert.equal(again.ok, true, failed(again));
  assert.deepEqual(again.keys, r.keys);
  assert.deepEqual(made, { issues: 5, pages: 1 });
  assert.ok(!JSON.stringify([r, again]).includes('account-'), 'account ids are never returned');
  for (const i of site.issues.values()) assert.doesNotMatch(i.fields.summary, /test/i);
});

test('ready: the analysis is recorded and each account owns its own flexibility', async () => {
  const { site } = demoSite();
  const store = createMemoryStore();
  const r = await atlasPrepare(store, opts(site, 'ready', 'b'));
  assert.equal(r.ok, true, failed(r));
  assert.ok(r.scopeId);
  const cid = r.steps.find((s) => s.step === 'commitment ids').cid;
  assert.equal((await store.get('commitment', cid.legal)).owner.accountId, A);
  assert.equal((await store.get('commitment', cid.overlap)).owner.accountId, B);
});

test('an interrupted take resumes without duplicates', async () => {
  const { site, made } = demoSite();
  const store = createMemoryStore();
  const link = site.linkBlocks;
  site.linkBlocks = async () => ({ error: { status: 500 } });
  assert.equal((await atlasPrepare(store, opts(site, 'sources'))).ok, false);
  site.linkBlocks = link;
  const r = await atlasPrepare(store, opts(site, 'sources'));
  assert.equal(r.ok, true, failed(r));
  assert.deepEqual(made, { issues: 5, pages: 1 });
});

test('across departments: each item is in its own project, two policies, same proof, filming names untouched', async () => {
  const { site, made } = demoSite();
  const seen = [];
  const createIssue = site.createIssue;
  site.createIssue = async (f) => { seen.push([f.projectKey, f.summary]); return createIssue(f); };
  const store = createMemoryStore();
  const projects = { eng: 'ENGX', legal: 'LEGX', mkt: 'MKTX', launch: 'SALX', docs: 'ENGX' };
  const r = await atlasPrepare(store, { ...opts(site, 'ready', 'dept'), projects });
  assert.equal(r.ok, true, failed(r));
  assert.deepEqual(seen.map(([p]) => p), ['ENGX', 'LEGX', 'MKTX', 'SALX', 'ENGX']);
  assert.ok(seen.every(([, s]) => s.startsWith('Orion 3.1: ')));
  assert.deepEqual(made, { issues: 5, pages: 2 });
  const hints = [];
  const chg = await deptChange(store, { take: 'dept', days: 14, site, push: async (k) => { hints.push(k); } });
  assert.equal(chg.ok, true, JSON.stringify(chg));
  assert.ok(hints.length > 0, 'the change reaches the work queue');
  const plain = createMemoryStore();
  await atlasPrepare(plain, opts(demoSite().site, 'ready', 'b'));
  assert.equal((await deptChange(plain, { take: 'b', days: 14, site, push: async () => {} })).ok, false, 'demo takes are refused');
  assert.equal((await atlasPrepare(createMemoryStore(), { ...opts(demoSite().site, 'ready', 'dept'), projects: { ...projects, mkt: 'ENGX' } })).ok, false, 'four departments need four projects');
});
