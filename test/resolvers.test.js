// The UI resolvers through @forge/resolver, with the live adapters replaced by the
// in-memory world: identity comes from the platform, admin actions are checked,
// inputs are validated and internal errors are not echoed.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { world, seedAtlas } from './support.js';

const w = world();
await seedAtlas(w);
let admin = false;
const logged = [];
mock.module('@forge/api', {
  defaultExport: {
    asUser: () => ({ requestJira: async () => ({ ok: true, status: 200, json: async () => ({ permissions: { ADMINISTER: { havePermission: admin } } }) }) }),
  },
  namedExports: { route: (s) => s.join('') },
});
mock.module(new URL('../src/handlers/deps.js', import.meta.url).href, {
  namedExports: {
    makeDeps: ({ accountId }) => w.deps(accountId),
    accountIdOf: (c) => c?.accountId ?? null,
    log: (x) => logged.push(x),
  },
});
const { handler } = await import('../src/handlers/resolvers.js');
const invoke = (functionKey, payload = {}, accountId = 'sample-sales', context = {}) =>
  handler({ call: { functionKey, payload }, context }, { principal: accountId ? { accountId } : {} });

test('every UI function needs a signed-in account; the payload cannot supply one', async () => {
  for (const fn of ['sample-status', 'scope-full', 'propose-relax', 'receipt', 'apply-to-jira', 'declare-lever', 'admin-rotate-key']) {
    const r = await invoke(fn, { accountId: 'sample-legal' }, null);
    assert.deepEqual([r.ok, r.code], [false, 'UNAUTHENTICATED'], fn);
  }
});

test('admin functions are refused without Jira ADMINISTER, and change nothing', async () => {
  for (const fn of ['admin-overview', 'admin-rotate-key', 'admin-retry-job']) {
    assert.equal((await invoke(fn, { key: 'x' })).code, 'FORBIDDEN', fn);
  }
  assert.equal((await w.store.get('settings', 'keyring')) ?? null, null);
  admin = true;
  const o = await invoke('admin-overview');
  assert.equal(o.ok, true);
  assert.equal(o.data.ledger.version > 0, true);
  assert.equal((await invoke('admin-rotate-key')).ok, true);
  admin = false;
});

test('propose-relax: bounded whole days on visible commitments only', async () => {
  const bad = [
    [{}, 'INVALID_INPUT'], [{ relax: { 'c:sample-legal:policy': 0 } }, 'INVALID_INPUT'],
    [{ relax: { 'c:sample-legal:policy': 1.5 } }, 'INVALID_INPUT'], [{ relax: { 'c:sample-legal:policy': -1 } }, 'INVALID_INPUT'],
    [{ relax: { 'c:sample-legal:policy': 366 } }, 'INVALID_INPUT'], [{ relax: Object.fromEntries(Array.from({ length: 13 }, (_, i) => [`c:${i}`, 1])) }, 'INVALID_INPUT'],
    [{ relax: { 'c:none': 1 } }, 'NOT_FOUND'],
  ];
  for (const [payload, code] of bad) assert.equal((await invoke('propose-relax', { scopeId: 'scope:atlas', ...payload })).code, code, JSON.stringify(payload));
  const ok = await invoke('propose-relax', { scopeId: 'scope:atlas', relax: { 'c:sample-legal:policy': 3, 'jl:sample-2': 2 } });
  assert.equal(ok.ok, true, ok.summary);
  assert.deepEqual(ok.data.requiredApprovers, ['sample-legal', 'sample-marketing']);
});

test('scope-full marks the caller’s own commitments, and a lever declared there takes effect', async () => {
  const s = await invoke('scope-full', { scopeId: 'scope:atlas' }, 'sample-legal');
  assert.equal(s.ok, true, JSON.stringify(s));
  const mine = s.data.model.commitments.filter((c) => c.mine).map((c) => c.id);
  assert.ok(mine.includes('c:sample-legal:policy'));
  assert.ok(!mine.includes('j:10188:due'));
  // The ledger head is compact: names and sources must be joined from the details.
  const due = s.data.model.commitments.find((c) => c.id === 'j:10188:due');
  assert.ok(due.source?.label, 'source label reaches the page');
  assert.ok(s.data.options.length > 0);
  for (const o of s.data.options) {
    for (const what of [o.what, ...(o.changes ?? []).map((c) => c.what)].filter(Boolean)) assert.doesNotMatch(what, /^(c|j|jl):/, 'options name the commitment, not its id');
  }
  const no = await invoke('declare-lever', { cid: 'c:sample-legal:policy', strength: 'HARD' }, 'sample-sales');
  assert.equal(no.code, 'FORBIDDEN');
  const yes = await invoke('declare-lever', { cid: 'c:sample-legal:policy', strength: 'NEGOTIABLE', flex: '4', cost: '2' }, 'sample-legal');
  assert.deepEqual([yes.ok, yes.data.flex, yes.data.cost], [true, 4, 2]);
});

test('the macro and the issue panel take their location from the product context, not the payload', async () => {
  const r = await invoke('issue-commitments', { issueId: '10101' }, 'sample-sales', { extension: {} });
  assert.ok(!r.ok || (r.data.commitments ?? []).length === 0, JSON.stringify(r).slice(0, 200));
  const here = await invoke('issue-commitments', {}, 'sample-sales', { extension: { issue: { id: '10101' } } });
  assert.equal(here.ok, true);
  assert.ok(here.data.commitments.length > 0);
});

test('an unexpected failure returns a generic message and logs no detail', async () => {
  const get = w.store.get;
  w.store.get = async () => { throw new TypeError('secret detail about j:10101'); };
  try {
    const r = await invoke('scope-full', { scopeId: 'scope:atlas' });
    assert.deepEqual([r.ok, r.code], [false, 'INTERNAL']);
    assert.ok(!JSON.stringify([r, logged]).includes('secret detail'));
  } finally {
    w.store.get = get;
  }
});
