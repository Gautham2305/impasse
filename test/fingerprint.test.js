// A6.5: deleted sources, removed links, changed owners, changed quote context.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { world, seedAtlas } from './support.js';
import { refreshSources } from '../src/services/fingerprint.js';
import { applyUpdates } from '../src/services/sync.js';
import { readHead } from '../src/store/ledger.js';
import { MACRO_KEY } from '../src/domain/sourcemap.js';

const jiraIssue = (id, key, fields) => ({ id, key, fields: { summary: key, project: { key: key.split('-')[0], name: key }, updated: '2026-12-16T10:00:00.000+0000', assignee: { accountId: `acct-${key}` }, ...fields } });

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
  await refreshSources({ ...w.deps('app'), readIssues: async () => [jiraIssue('2', 'LEGAL-2', {})], readPages: async () => [edited] }, ['j:1:due'], { scope });
  assert.equal((await w.store.get('commitment', 'j:1:due')).status, 'SOURCE_DELETED');
  // Page trashed.
  await refreshSources({ ...w.deps('app'), readIssues: async () => keyed, readPages: async () => [{ ...edited, status: 'trashed' }] }, [textCid], { scope });
  assert.equal((await w.store.get('commitment', textCid)).status, 'SOURCE_DELETED');
});
