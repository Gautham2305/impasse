// Background work: hints → deduplicated jobs; fenced runs; sweep revalidates receipts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { world, seedAtlas } from './support.js';
import { onSourceHint, runJob, sweep } from '../src/services/worker.js';
import { propose, approvalView, approve } from '../src/services/negotiation.js';

const issue = (id, key, fields) => ({ id, key, fields: { summary: key, project: { key: key.split('-')[0], name: key }, updated: '2026-12-16T10:00:00.000+0000', ...fields } });

test('duplicate hints for the same source version run once; untracked anchors are ignored', async () => {
  const w = world();
  await seedAtlas(w);
  const pushed = [];
  const push = async (k) => pushed.push(k);
  const d = w.deps('app');
  for (let i = 0; i < 5; i++) await onSourceHint(d, { anchor: 'i:10188', version: 1765880000000 }, push);
  assert.equal(pushed.length, 1);
  assert.deepEqual(await onSourceHint(d, { anchor: 'i:55555', version: 1 }, push), { ignored: 'not_tracked' });
  assert.deepEqual(await onSourceHint(d, { anchor: 'x:1', version: 1 }, push), { ignored: 'bad_anchor' });
  let reads = 0;
  const deps = { ...d, readIssues: async (ids) => (reads++, ids.map((id) => issue(id, id === '10188' ? 'SALES-88' : `K-${id}`, { duedate: '2027-02-01' }))), readPages: async () => [] };
  assert.equal((await runJob(deps, pushed[0], push)).done, true);
  assert.equal((await runJob(deps, pushed[0], push)).skipped, true, 'second delivery of the same job is a no-op');
  assert.equal(reads, 1);
  assert.equal((await w.store.get('job', pushed[0])).state, 'SUCCEEDED');
});

test('a failing job backs off and is re-pushed with a delay; the sweep revalidates active receipts', async () => {
  const w = world();
  // This test is about Jira re-reads; an unreadable page would rightly make the receipt UNKNOWN (fail-closed.test.js).
  await seedAtlas(w, { mutateModel: (m) => { for (const c of m.commitments) if (c.source?.type === 'confluence-macro') c.source.type = 'sample'; } });
  const pushed = [];
  const push = async (k, delay) => pushed.push([k, delay ?? 0]);
  const d = w.deps('app');
  await onSourceHint(d, { anchor: 'i:10188', version: 2 }, push);
  const boom = { ...d, readIssues: async () => { throw Object.assign(new Error('x'), { code: 'HTTP_SEARCH' }); }, readPages: async () => [] };
  assert.equal((await runJob(boom, pushed[0][0], push)).failed, true);
  assert.ok(pushed.at(-1)[1] >= 29 && pushed.at(-1)[1] <= 30, 'first backoff is 30 s');
  assert.equal((await w.store.get('job', pushed[0][0])).state, 'RETRY_WAIT');

  // Align the ledger with "Jira" (real fingerprints), then negotiate and accept.
  await w.store.transact([{ op: 'set', entity: 'settings', key: 'jira-fields', value: { version: 1, startFieldId: 'customfield_start' } }]);
  const jira = (startDate, updated) => {
    const mk = (id, key, team, fields, links = []) => ({ id, key, fields: { summary: key, project: { key: key.split('-')[0], name: team }, updated, assignee: { accountId: `sample-${team.toLowerCase()}` }, issuelinks: links.map(([lid, oid, okey]) => ({ id: lid, type: { name: 'Blocks' }, outwardIssue: { id: oid, key: okey } })), ...fields } });
    const all = [
      mk('10101', 'PLAT-101', 'Engineering', { customfield_start: startDate, timeoriginalestimate: 12 * 28800 }, [['sample-1', '10107', 'LEGAL-7'], ['sample-4', '10112', 'DOCS-12']]),
      mk('10107', 'LEGAL-7', 'Legal', {}, [['sample-2', '10103', 'MKT-3']]),
      mk('10103', 'MKT-3', 'Marketing', { timeoriginalestimate: 7 * 28800 }, [['sample-3', '10188', 'SALES-88']]),
      mk('10188', 'SALES-88', 'Sales', { duedate: '2027-02-01' }),
      mk('10112', 'DOCS-12', 'Docs', { duedate: '2027-01-28', timeoriginalestimate: 5 * 28800 }),
    ];
    return async (ids) => all.filter((i) => ids.includes(i.id));
  };
  const { refreshSources } = await import('../src/services/fingerprint.js');
  const head = (await import('../src/store/ledger.js')).readHead;
  await refreshSources({ ...d, readIssues: jira('2027-01-08', '2026-12-16T10:00:00.000+0000'), readPages: async () => [] }, (await head(w.store)).commitments.map((c) => c.id));
  const p = await propose(w.deps('sample-sales'), 'sample-sales', { scopeId: 'scope:atlas', changes: [{ op: 'edit', cid: 'c:sample-legal:policy', value: 7 }, { op: 'edit', cid: 'jl:sample-2', value: -2 }] });
  assert.deepEqual(p.requiredApprovers, ['sample-legal', 'sample-marketing']);
  let r;
  for (const who of p.requiredApprovers) {
    const v = await approvalView(w.deps(who), who, p.proposalId);
    r = await approve(w.deps(who), who, { proposalId: p.proposalId, bindingHash: v.bindingHash, decision: 'approve' });
  }
  assert.equal(r.state, 'ACCEPTED');
  // A routine touch of every issue (same values) keeps the agreement valid.
  const touch = { ...d, readIssues: jira('2027-01-08', '2026-12-17T09:00:00.000+0000'), readPages: async () => [] };
  const out = await sweep(d, push);
  assert.equal(out.scheduled, 1);
  const k1 = pushed.find(([k]) => k.startsWith('reval:'))[0];
  assert.equal((await runJob(touch, k1, push)).outcome, 'CURRENT');
  assert.equal((await w.store.get('receipt', r.receiptId)).lifecycle, 'ACTIVE');
  assert.equal((await w.store.get('commitment', 'jl:sample-2')).value, -2, 'negotiated overlap kept');
  // Next hour: Engineering's start moved 4 days later in Jira → the agreement breaks.
  w.advance(3_600_000);
  assert.equal((await sweep(d, push)).scheduled, 1);
  const k2 = pushed.filter(([k]) => k.startsWith('reval:')).at(-1)[0];
  const moved = { ...d, readIssues: jira('2027-01-12', '2026-12-17T11:00:00.000+0000'), readPages: async () => [] };
  assert.equal((await runJob(moved, k2, push)).outcome, 'BROKEN');
  assert.equal((await w.store.get('receipt', r.receiptId)).lifecycle, 'BROKEN');
  assert.equal((await sweep(d, push)).scheduled, 0, 'broken receipts are not revalidated again');
});
