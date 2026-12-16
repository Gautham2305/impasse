// A source that cannot be read, or a product that cannot be asked, never makes a
// commitment disappear: the last value stays in force and nothing is accepted,
// re-issued or shown as current on it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { world, seedAtlas } from './support.js';
import { refreshSources } from '../src/services/fingerprint.js';
import { onSourceHint, runJob } from '../src/services/worker.js';
import { checkFreshness } from '../src/services/receipts.js';
import { checkCommitment } from '../src/services/status.js';
import { accept, propose, approvalView, approve } from '../src/services/negotiation.js';
import { readHead } from '../src/store/ledger.js';

const forbidden = () => Promise.reject(Object.assign(new Error('no'), { code: 'FORBIDDEN' }));
const byId = async (w) => new Map((await readHead(w.store)).commitments.map((c) => [c.id, c]));

test('issues the app cannot see or read keep their commitments, marked unavailable', async () => {
  for (const readIssues of [async () => [], forbidden]) {
    const w = world();
    await seedAtlas(w);
    const before = (await byId(w)).get('j:10101:est');
    const r = await refreshSources({ ...w.deps('app'), readIssues, readPages: forbidden }, ['j:10101:est']);
    assert.deepEqual(r.unavailable, ['j:10101:est']);
    const after = (await byId(w)).get('j:10101:est');
    assert.deepEqual([after.status, after.value], [before.status, before.value]);
    const d = await w.store.get('commitment', 'j:10101:est');
    assert.equal(d.unavailable, true);
    const receipt = { commitments: [{ id: d.id, rev: before.rev, fingerprint: d.fingerprint }] };
    assert.equal(checkFreshness(receipt, new Map([[d.id, d]])).status, 'UNKNOWN');
  }
});

test('a page that cannot be read (product not connected) keeps its commitments', async () => {
  const w = world();
  await seedAtlas(w);
  const cid = (await readHead(w.store)).commitments.find((c) => c.src?.startsWith('p:')).id;
  for (const readPages of [forbidden, async (ids) => [{ id: ids[0], status: 'current', version: 9, adf: null }]]) {
    const r = await refreshSources({ ...w.deps('app'), readIssues: forbidden, readPages }, [cid]);
    assert.deepEqual(r.unavailable, [cid]);
    assert.notEqual((await byId(w)).get(cid).status, 'SOURCE_DELETED');
  }
});

test('only a delete event removes a commitment whose issue is gone', async () => {
  const w = world();
  await seedAtlas(w);
  const deps = { ...w.deps('app'), readIssues: async () => [], readPages: forbidden };
  const { key } = await onSourceHint(deps, { anchor: 'i:10101', version: 'deleted', deleted: true }, async () => {});
  await runJob(deps, key, async () => {});
  assert.equal((await byId(w)).get('j:10101:est').status, 'SOURCE_DELETED');
});

test('accept is refused while a source involved cannot be checked', async () => {
  const w = world();
  await seedAtlas(w);
  const p = await propose(w.deps('sample-sales'), 'sample-sales', { scopeId: 'scope:atlas', changes: [{ op: 'edit', cid: 'c:sample-legal:policy', value: 7 }, { op: 'edit', cid: 'jl:sample-2', value: -2 }] });
  const down = (who) => {
    const d = w.deps(who);
    return { ...d, refreshSources: (cids) => refreshSources({ ...d, readIssues: forbidden, readPages: forbidden }, cids) };
  };
  const version = (await readHead(w.store)).commitments.map((c) => `${c.id}:${c.status}`);
  for (const who of ['sample-legal', 'sample-marketing']) {
    const view = await approvalView(down(who), who, p.proposalId);
    await approve(down(who), who, { proposalId: p.proposalId, bindingHash: view.bindingHash, decision: 'approve' });
  }
  const r = await accept(down('sample-sales'), 'sample-sales', { proposalId: p.proposalId });
  assert.equal(r.code, 'SOURCE_UNAVAILABLE');
  assert.equal((await w.store.get('proposal', p.proposalId)).state === 'ACCEPTED', false);
  assert.deepEqual((await readHead(w.store)).commitments.map((c) => `${c.id}:${c.status}`), version, 'nothing dropped');
});

test('a visibility check that fails refuses the answer instead of hiding commitments', async () => {
  const w = world({ failFor: new Set(['flaky']) });
  await seedAtlas(w);
  await assert.rejects(checkCommitment(w.deps('flaky'), 'flaky', { kind: 'DEADLINE', subject: { event: 'e:10101:f' }, value: '2027-01-01' }), (e) => e.code === 'SOURCE_AUTH_UNAVAILABLE');
});
