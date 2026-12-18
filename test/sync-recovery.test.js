// Source sync edge cases: no-op jobs, sources that come back unchanged, and the
// owner's way out when a delete event was missed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { world, seedAtlas } from './support.js';
import { applyUpdates } from '../src/services/sync.js';
import { enqueue, claim } from '../src/store/jobs.js';
import { readHead } from '../src/store/ledger.js';
import { refreshSources } from '../src/services/fingerprint.js';
import { releaseSource, listUnreadable } from '../src/services/commitments.js';
import { versionKey } from '../src/domain/ids.js';

const CID = 'j:10101:est';
const get = async (w, cid = CID) => (await readHead(w.store)).commitments.find((c) => c.id === cid);
const journalBeyond = async (w, v) => w.store.get('journal', `jrn:${versionKey(v + 1)}`);

async function claimed(w, key, leaseMs = 60_000) {
  await enqueue(w.store, { key, type: 'refresh', payload: {}, now: w.clock() });
  return claim(w.store, key, { now: w.clock(), leaseMs });
}

test('a job that changes nothing finishes without writing a ledger version', async () => {
  const w = world();
  await seedAtlas(w);
  const before = await readHead(w.store);
  const c = await claimed(w, 'reval:x:1');
  const r = await applyUpdates(w.deps('app'), [{ cid: CID, value: 12, fingerprint: `fp:${CID}:1`, sourceVersion: 1 }], { claim: c });
  assert.deepEqual([r.committed, r.result.changed], [false, []]);
  assert.equal((await readHead(w.store)).version, before.version);
  assert.equal(await journalBeyond(w, before.version), undefined);
  assert.equal((await w.store.get('job', c.key)).state, 'SUCCEEDED');
});

test('a no-op job whose lease was reclaimed cannot finish it', async () => {
  const w = world();
  await seedAtlas(w);
  const stale = await claimed(w, 'reval:x:2', 1);
  w.advance(10);
  const fresh = await claim(w.store, stale.key, { now: w.clock(), leaseMs: 60_000 });
  assert.ok(fresh);
  await assert.rejects(applyUpdates(w.deps('app'), [], { claim: stale }), (e) => e.code === 'BUSY_RETRY');
  const job = await w.store.get('job', stale.key);
  assert.deepEqual([job.state, job.fence], ['RUNNING', fresh.fence]);
});

test('a no-op decision is retried if the ledger moved under it', async () => {
  const w = world();
  await seedAtlas(w);
  const c = await claimed(w, 'reval:x:3');
  const deps = w.deps('app');
  const real = deps.store.transact.bind(deps.store);
  let raced = false;
  const store = {
    ...deps.store,
    get: deps.store.get.bind(deps.store),
    transact: async (ops) => {
      if (!raced && ops.some((o) => o.op === 'check' && o.entity === 'ledger')) {
        raced = true;
        await applyUpdates({ ...deps, store: { ...deps.store, transact: real } }, [{ cid: CID, value: 13, fingerprint: 'fp:new', sourceVersion: 2 }]);
      }
      return real(ops);
    },
  };
  const before = (await readHead(w.store)).version;
  await applyUpdates({ ...deps, store }, [], { claim: c });
  assert.equal(raced, true);
  assert.equal((await readHead(w.store)).version, before + 1, 'only the racing change wrote a version');
  assert.equal((await w.store.get('job', c.key)).state, 'SUCCEEDED');
});

test('a source that returns unchanged clears its unavailable flag', async () => {
  const w = world();
  await seedAtlas(w);
  const same = { cid: CID, value: (await get(w)).value, fingerprint: `fp:${CID}:1`, sourceVersion: 1 };
  await applyUpdates(w.deps('app'), [{ cid: CID, unavailable: true }]);
  await applyUpdates(w.deps('app'), [same]);
  assert.equal((await w.store.get('commitment', CID)).unavailable, undefined);
});

test('a page restored from the trash at the same version comes back', async () => {
  const w = world();
  await seedAtlas(w);
  await applyUpdates(w.deps('app'), [{ cid: CID, deleted: true }]);
  await applyUpdates(w.deps('app'), [{ cid: CID, value: 12, fingerprint: `fp:${CID}:1`, sourceVersion: 1 }]);
  assert.equal((await get(w)).status, 'CONFIRMED');
});

/* ---------- owner recovery ---------- */

/** Deps in which the app cannot read issue 10101 and nobody else can see it either. */
function missedDelete({ owner, gone = true, admin = false, failFor } = {}) {
  const hidden = gone ? Object.fromEntries(['sample-engineering', 'sample-sales', 'boss'].map((p) => [p, new Set(['i:10101'])])) : {};
  const w = world({ hidden, failFor });
  const deps = (who) => {
    const d = w.deps(who);
    return {
      ...d,
      isAdmin: async () => admin,
      refreshSources: (cids) => refreshSources({ ...d, readIssues: async () => [], readPages: async () => [] }, cids),
    };
  };
  const setup = async () => {
    await seedAtlas(w, { mutateModel: (m) => { if (owner !== undefined) m.commitments.find((c) => c.id === CID).owner = owner; } });
    await deps('app').refreshSources([CID]);
    return (await w.store.get('commitment', CID)).owner?.accountId;
  };
  return { w, deps, setup };
}

test('the owner releases a commitment whose delete event was missed; it stays in the journal', async () => {
  const x = missedDelete();
  const owner = await x.setup();
  assert.equal(owner, 'sample-engineering');
  assert.deepEqual((await listUnreadable(x.deps(owner), owner)).map((c) => c.cid), [CID]);
  const r = await releaseSource(x.deps(owner), owner, { cid: CID, confirm: true });
  assert.deepEqual([r.status, r.changed], ['SOURCE_DELETED', true]);
  const d = await x.w.store.get('commitment', CID);
  assert.deepEqual([d.status, d.unavailable, d.releasedBy, d.sourceVersion], ['SOURCE_DELETED', undefined, owner, null]);
  const head = await readHead(x.w.store);
  const j = await x.w.store.get('journal', `jrn:${versionKey(head.version)}`);
  assert.deepEqual([j.type, j.actor, j.ref], ['RELEASE_SOURCE', owner, CID]);
  assert.deepEqual(await listUnreadable(x.deps(owner), owner), []);
  // If the source turns out to exist after all, reading it brings the commitment back.
  await applyUpdates(x.w.deps('app'), [{ cid: CID, value: d.value, fingerprint: d.fingerprint, sourceVersion: 1 }]);
  assert.equal((await get(x.w)).status, 'CONFIRMED');
});

test('release is refused to others, without confirmation, and while the source can still be seen', async () => {
  const x = missedDelete();
  const owner = await x.setup();
  await assert.rejects(releaseSource(x.deps('sample-sales'), 'sample-sales', { cid: CID, confirm: true }), (e) => e.code === 'NOT_FOUND');
  await assert.rejects(releaseSource(x.deps(owner), owner, { cid: CID }), (e) => e.code === 'INVALID_INPUT');
  assert.deepEqual(await listUnreadable(x.deps('sample-sales'), 'sample-sales'), []);

  const visible = missedDelete({ gone: false });
  const o = await visible.setup();
  await assert.rejects(releaseSource(visible.deps(o), o, { cid: CID, confirm: true }), (e) => e.code === 'INVALID_INPUT');
  assert.equal((await get(visible.w)).status, 'CONFIRMED');
});

test('release is refused when the source can be read again, or access cannot be checked', async () => {
  const x = missedDelete();
  const owner = await x.setup();
  const back = { ...x.deps(owner), refreshSources: (cids) => applyUpdates(x.w.deps('app'), [{ cid: CID, value: 12, fingerprint: `fp:${CID}:1`, sourceVersion: 1 }]).then(() => ({ unavailable: [] })) };
  await assert.rejects(releaseSource(back, owner, { cid: CID, confirm: true }), (e) => e.code === 'INVALID_INPUT');
  assert.equal((await get(x.w)).status, 'CONFIRMED');

  const down = missedDelete({ failFor: new Set(['sample-engineering']) });
  const o = await down.setup();
  await assert.rejects(releaseSource(down.deps(o), o, { cid: CID, confirm: true }), (e) => e.code === 'SOURCE_AUTH_UNAVAILABLE');
  assert.equal((await get(down.w)).status, 'CONFIRMED');
});

test('an ownerless commitment can be released by a Jira administrator only', async () => {
  const no = missedDelete({ owner: null });
  await no.setup();
  await assert.rejects(releaseSource(no.deps('boss'), 'boss', { cid: CID, confirm: true }), (e) => e.code === 'NOT_FOUND');
  const yes = missedDelete({ owner: null, admin: true });
  await yes.setup();
  assert.equal((await releaseSource(yes.deps('boss'), 'boss', { cid: CID, confirm: true })).status, 'SOURCE_DELETED');
});
