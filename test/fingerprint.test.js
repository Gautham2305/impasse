// A6.5: deleted sources, removed links, changed owners, changed quote context.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { world, seedAtlas } from './support.js';
import { refreshSources } from '../src/services/fingerprint.js';
import { applyUpdates } from '../src/services/sync.js';
import { readHead } from '../src/store/ledger.js';
import { MACRO_KEY } from '../src/domain/sourcemap.js';

// As Jira returns them: requested fields that are empty come back as null (a cleared value).
const jiraIssue = (id, key, fields) => ({ id, key, fields: { summary: key, project: { key: key.split('-')[0], name: key }, updated: '2026-12-16T10:00:00.000+0000', assignee: { accountId: `acct-${key}` }, duedate: null, timeoriginalestimate: null, customfield_10015: null, issuelinks: [], ...fields } });

async function seedSmall(w) {
  const ev = (t) => [{ id: `e:${t}:s`, kind: 'start', task: t, label: t }, { id: `e:${t}:f`, kind: 'finish', task: t, label: t }];
  const page = { id: '9001', version: 4, adf: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Intro.' }] }, { type: 'paragraph', content: [{ type: 'text', text: 'Reviews require at least 10 days after PLAT-1.' }] }] } };
  await applyUpdates(w.deps('app'), [
    { cid: 'j:1:due', commitment: { kind: 'DEADLINE', subject: { event: 'e:1:f' }, value: '2027-02-01', strength: 'HARD', status: 'CONFIRMED', src: 'i:1', owner: { accountId: 'acct-PLAT-1' } }, fingerprint: 'x', sourceVersion: 1, event: [...ev('1'), ...ev('2')] },
    { cid: 'jl:77', commitment: { kind: 'PRECEDENCE', subject: { from: 'e:1:f', to: 'e:2:s' }, value: 0, strength: 'HARD', status: 'CONFIRMED', src: 'i:1,i:2', owner: { accountId: 'acct-PLAT-1' } }, fingerprint: 'y', sourceVersion: 1 },
  ]);
  return page;
}

test('field cleared → SOURCE_DELETED; link removed → SOURCE_DELETED; owner change bumps rev', async () => {
  const w = world();
  await seedSmall(w);
  const before = await readHead(w.store);
  const readIssues = async () => [jiraIssue('1', 'PLAT-1', { assignee: { accountId: 'acct-new' } }), jiraIssue('2', 'MKT-2', {})];
  await refreshSources({ ...w.deps('app'), readIssues, readPages: async () => [] }, ['j:1:due', 'jl:77']);
  const head = await readHead(w.store);
  const byId = new Map(head.commitments.map((c) => [c.id, c]));
  assert.equal(byId.get('j:1:due').status, 'SOURCE_DELETED');
  assert.equal(byId.get('jl:77').status, 'SOURCE_DELETED');
  assert.ok(head.version > before.version);
});

test('owner change alone bumps rev and is recorded', async () => {
  const w = world();
  await seedSmall(w);
  const readIssues = async () => [jiraIssue('1', 'PLAT-1', { duedate: '2027-02-01', assignee: { accountId: 'acct-new' }, issuelinks: [{ id: '77', type: { name: 'Blocks' }, outwardIssue: { id: '2', key: 'MKT-2' } }] }), jiraIssue('2', 'MKT-2', {})];
  await refreshSources({ ...w.deps('app'), readIssues, readPages: async () => [] }, ['j:1:due']);
  const d = await w.store.get('commitment', 'j:1:due');
  assert.equal(d.owner.accountId, 'acct-new');
  assert.equal(d.rev, 2);
  assert.equal(d.status, 'CONFIRMED');
});

test('issue deleted → SOURCE_DELETED; macro removed from page → SOURCE_DELETED; quote context change → UNCONFIRMED', async () => {
  const w = world();
  const page = await seedSmall(w);
  const keyed = [jiraIssue('1', 'PLAT-1', { duedate: '2027-02-01' }), jiraIssue('2', 'LEGAL-2', {})];
  // Seed a macro and a confirmed text reading on page 9001.
  const macroPage = structuredClone(page);
  macroPage.adf.content.push({ type: 'extension', attrs: { extensionKey: `x/${MACRO_KEY}`, localId: 'm1', parameters: { guestParams: { kind: 'DEADLINE', toKey: 'LEGAL-2', value: '2027-03-01' } } } });
  const { mapMacros, mapReadings } = await import('../src/domain/sourcemap.js');
  const k2i = new Map([['PLAT-1', '1'], ['LEGAL-2', '2']]);
  const mu = mapMacros(macroPage, k2i).updates[0];
  const ru = mapReadings({ ...macroPage, subjectKey: 'LEGAL-2' }, k2i).updates[0];
  await applyUpdates(w.deps('app'), [{ ...mu, ownerId: undefined }, { ...ru, commitment: { ...ru.commitment, status: 'CONFIRMED' } }]);
  const textCid = ru.cid;
  const macroCid = mu.cid;
  // Page edited: macro removed, intro text changed (context), quote unchanged.
  const edited = structuredClone(page);
  edited.version = 5;
  edited.adf.content[0].content[0].text = 'Updated introduction for 2027.';
  const scope = { definition: { pages: [{ pageId: '9001', subjectKey: 'LEGAL-2' }] } };
  await refreshSources({ ...w.deps('app'), readIssues: async () => keyed, readPages: async () => [edited] }, [textCid, macroCid], { scope });
  assert.equal((await w.store.get('commitment', macroCid)).status, 'SOURCE_DELETED');
  const t = await w.store.get('commitment', textCid);
  assert.equal(t.status, 'UNCONFIRMED', 'changed context returns a confirmed reading to unconfirmed');
  // Whole issue gone.
  await refreshSources({ ...w.deps('app'), readIssues: async () => [jiraIssue('2', 'LEGAL-2', {})], readPages: async () => [edited] }, ['j:1:due'], { scope, deletedAnchors: ['i:1'] });
  assert.equal((await w.store.get('commitment', 'j:1:due')).status, 'SOURCE_DELETED');
  // Page trashed.
  await refreshSources({ ...w.deps('app'), readIssues: async () => keyed, readPages: async () => [{ ...edited, status: 'trashed' }] }, [textCid], { scope });
  assert.equal((await w.store.get('commitment', textCid)).status, 'SOURCE_DELETED');
});

test('A5: a multi-batch refresh by a reclaimed worker cannot finish the job or commit later batches', async () => {
  const { enqueue, claim } = await import('../src/store/jobs.js');
  const w = world();
  const ev = [];
  const ups = [];
  for (let n = 1; n <= 20; n++) {
    ev.push({ id: `e:${n}:s`, kind: 'start', task: String(n), label: String(n) }, { id: `e:${n}:f`, kind: 'finish', task: String(n), label: String(n) });
    ups.push({ cid: `j:${n}:due`, commitment: { kind: 'DEADLINE', subject: { event: `e:${n}:f` }, value: '2027-02-01', strength: 'HARD', status: 'CONFIRMED', src: `i:${n}` }, fingerprint: 'a', sourceVersion: 1 });
  }
  ups[0].event = ev;
  await applyUpdates(w.deps('app'), ups.slice(0, 17));
  await applyUpdates(w.deps('app'), ups.slice(17));
  const now = w.clock();
  await enqueue(w.store, { key: 'sync:all', type: 'refresh', payload: {}, now });
  const old = await claim(w.store, 'sync:all', { now, leaseMs: 1000 });
  let batches = 0;
  const readIssues = async (ids) => {
    if (++batches === 1) {
      // lease expires and another worker reclaims before the old one commits anything
      const fresh = await claim(w.store, 'sync:all', { now: now + 5000, leaseMs: 60000 });
      assert.ok(fresh && fresh.fence === old.fence + 1);
    }
    return ids.map((id) => jiraIssue(id, `K-${id}`, { duedate: '2027-03-01' }));
  };
  await assert.rejects(refreshSources({ ...w.deps('app'), readIssues, readPages: async () => [] }, ups.map((u) => u.cid), { claim: old }));
  assert.equal((await w.store.get('commitment', 'j:1:due')).value, '2027-02-01', 'expired worker wrote nothing');
  assert.equal((await w.store.get('job', 'sync:all')).state, 'RUNNING', 'job still owned by the new worker');
});

test('an accepted (negotiated) value survives source touches that do not change the source fingerprint', async () => {
  const w = world();
  await seedSmall(w);
  // Simulate an accepted negotiation: ledger value differs from what the source says, fingerprint unchanged.
  const { mutate, detailOp } = await import('../src/store/ledger.js');
  const { headOf } = await import('../src/services/sync.js');
  await mutate(w.store, async (state) => {
    const d = await w.store.get('commitment', 'j:1:due');
    const next = { ...d, value: '2027-02-08', rev: d.rev + 1 };
    return { model: { events: state.events, commitments: state.commitments.map((c) => (c.id === d.id ? headOf(next) : c)) }, ops: [detailOp(next, d.rev)], journal: { type: 'ACCEPT', actor: 't' } };
  });
  const before = await w.store.get('commitment', 'j:1:due');
  await applyUpdates(w.deps('app'), [{ cid: 'j:1:due', value: '2027-02-01', fingerprint: before.fingerprint, sourceVersion: 99 }]);
  assert.equal((await w.store.get('commitment', 'j:1:due')).value, '2027-02-08', 'unrelated issue edit must not undo the agreement');
  await applyUpdates(w.deps('app'), [{ cid: 'j:1:due', value: '2027-02-15', fingerprint: 'changed', sourceVersion: 100 }]);
  assert.equal((await w.store.get('commitment', 'j:1:due')).value, '2027-02-15', 'a real source change re-declares the value');
});

test('start dates are never marked deleted when the start-date field is unknown', async () => {
  const w = world();
  const ev = [{ id: 'e:1:s', kind: 'start', task: '1', label: '1' }, { id: 'e:1:f', kind: 'finish', task: '1', label: '1' }];
  await applyUpdates(w.deps('app'), [{ cid: 'j:1:start', commitment: { kind: 'RELEASE', subject: { event: 'e:1:s' }, value: '2027-01-08', strength: 'HARD', status: 'CONFIRMED', src: 'i:1' }, fingerprint: 'x', sourceVersion: 1, event: ev }]);
  await refreshSources({ ...w.deps('app'), readIssues: async () => [jiraIssue('1', 'PLAT-1', {})], readPages: async () => [] }, ['j:1:start']);
  assert.equal((await w.store.get('commitment', 'j:1:start')).status, 'CONFIRMED');
  await w.store.transact([{ op: 'set', entity: 'settings', key: 'jira-fields', value: { version: 1, startFieldId: 'customfield_10015' } }]);
  await refreshSources({ ...w.deps('app'), readIssues: async () => [jiraIssue('1', 'PLAT-1', {})], readPages: async () => [] }, ['j:1:start']);
  assert.equal((await w.store.get('commitment', 'j:1:start')).status, 'SOURCE_DELETED', 'with the field known, a cleared start is a deletion');
});

test('a page reading that depends on the scope subject survives a re-read without the scope (accept, sweep)', async () => {
  const { mapIssues, mapReadings } = await import('../src/domain/sourcemap.js');
  const w = world();
  const issue = (id, key) => ({ id, key, fields: { summary: key, issuelinks: [], reporter: { accountId: 'u1' }, project: { key: 'PLAT' }, updated: '2027-01-01T00:00:00.000Z' } });
  const issues = [issue('901', 'PLAT-1'), issue('902', 'PLAT-2')];
  const mapped = mapIssues(issues);
  const adf = { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Legal approval requires a minimum of 10 calendar days after PLAT-1 is complete.' }] }] };
  const page = { id: '555', version: 2, status: 'current', ownerId: 'u1', adf };
  const r = mapReadings({ ...page, subjectKey: 'PLAT-2' }, mapped.keyToId);
  assert.equal(r.updates.length, 1);
  assert.equal(r.updates[0].commitment.source.subjectKey, 'PLAT-2');
  await applyUpdates(w.deps('u1'), [...mapped.updates.filter((u) => !u.absent).map((u) => u), { ...r.updates[0], event: mapped.events }]);
  const cid = r.updates[0].cid;
  const deps = { ...w.deps('u1'), readIssues: async () => issues, readPages: async () => [page] };
  await refreshSources(deps, [cid]); // no scope passed, as from accept or the sweep
  const c = (await readHead(w.store)).commitments.find((x) => x.id === cid);
  assert.equal(c.status, 'UNCONFIRMED', 'still a live reading, not SOURCE_DELETED');
});

test('a field Jira no longer returns (time tracking switched off) keeps its commitment (2026-12-21)', async () => {
  const w = world();
  const ev = [{ id: 'e:1:s', kind: 'start', task: '1', label: '1' }, { id: 'e:1:f', kind: 'finish', task: '1', label: '1' }];
  await applyUpdates(w.deps('app'), [{ cid: 'j:1:est', commitment: { kind: 'DURATION', subject: { task: '1' }, value: 5, strength: 'HARD', status: 'CONFIRMED', src: 'i:1' }, fingerprint: 'x', sourceVersion: 1, event: ev }]);
  const withoutField = jiraIssue('1', 'PLAT-1', {});
  delete withoutField.fields.timeoriginalestimate;
  await refreshSources({ ...w.deps('app'), readIssues: async () => [withoutField], readPages: async () => [] }, ['j:1:est']);
  assert.equal((await w.store.get('commitment', 'j:1:est')).status, 'CONFIRMED');
  await refreshSources({ ...w.deps('app'), readIssues: async () => [jiraIssue('1', 'PLAT-1', {})], readPages: async () => [] }, ['j:1:est']);
  assert.equal((await w.store.get('commitment', 'j:1:est')).status, 'SOURCE_DELETED', 'returned as null: cleared');
});
