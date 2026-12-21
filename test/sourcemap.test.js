import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mapIssues, mapMacros, mapReadings, adfText, MACRO_KEY } from '../src/domain/sourcemap.js';

const issue = (id, key, fields) => ({ id, key, fields: { summary: key, project: { key: key.split('-')[0], name: key.split('-')[0] }, updated: '2026-12-15T10:00:00.000+0000', assignee: { accountId: `acct-${key}` }, ...fields } });
const issues = [
  issue('10101', 'PLAT-101', { customfield_10015: '2027-01-08', timeoriginalestimate: 12 * 28800, issuelinks: [{ id: '501', type: { name: 'Blocks' }, outwardIssue: { id: '10107', key: 'LEGAL-7' } }, { id: '502', type: { name: 'Relates' }, outwardIssue: { id: '10103', key: 'MKT-3' } }, { id: '503', type: { name: 'Blocks' }, outwardIssue: { id: '99999', key: 'OUT-1' } }] }),
  issue('10107', 'LEGAL-7', { issuelinks: [{ id: '501', type: { name: 'Blocks' }, inwardIssue: { id: '10101', key: 'PLAT-101' } }] }),
  issue('10188', 'SALES-88', { duedate: '2027-02-01', timeoriginalestimate: 1 }),
  issue('10200', 'BAD-1', { duedate: '2027-02-30' }),
];

test('Jira fields and links map one fact to one commitment', () => {
  const m = mapIssues(issues, { startFieldId: 'customfield_10015' });
  const byCid = new Map(m.updates.filter((u) => !u.absent).map((u) => [u.cid, u]));
  assert.equal(byCid.get('j:10101:start').commitment.value, '2027-01-08');
  assert.equal(byCid.get('j:10101:est').commitment.value, 12);
  assert.equal(byCid.get('j:10101:est').assumption, '1 estimate day = 1 calendar day (8 h)');
  assert.equal(byCid.get('j:10188:est').commitment.value, 1, 'ceil of a partial day');
  assert.deepEqual(byCid.get('jl:501').commitment.subject, { from: 'e:10101:f', to: 'e:10107:s' });
  assert.equal(byCid.get('jl:501').commitment.src, 'i:10101,i:10107');
  assert.ok(!byCid.has('jl:502'), 'non-Blocks links ignored');
  assert.ok(!byCid.has('jl:503'), 'links leaving the scope ignored');
  assert.equal([...byCid.keys()].filter((k) => k === 'jl:501').length, 1, 'link deduplicated across both sides');
  assert.deepEqual(m.invalid, [{ ref: 'BAD-1:due', reason: 'INVALID_DATE', src: 'i:10200' }]);
  assert.ok(m.updates.some((u) => u.cid === 'j:10107:due' && u.absent));
  assert.equal(byCid.get('j:10188:due').commitment.owner.accountId, 'acct-SALES-88');
  assert.equal(byCid.get('jl:501').commitment.owner.accountId, 'acct-LEGAL-7', 'a link belongs to the blocked side');
  assert.equal(m.events.length, 8);
});

test('fingerprints change with the value only', () => {
  const a = mapIssues([issue('1', 'A-1', { duedate: '2027-02-01' })]).updates.find((u) => u.cid === 'j:1:due');
  const b = mapIssues([issue('1', 'A-1', { duedate: '2027-02-01', summary: 'renamed' })]).updates.find((u) => u.cid === 'j:1:due');
  const c = mapIssues([issue('1', 'A-1', { duedate: '2027-02-02' })]).updates.find((u) => u.cid === 'j:1:due');
  assert.equal(a.fingerprint, b.fingerprint);
  assert.notEqual(a.fingerprint, c.fingerprint);
});

const keyToId = new Map([['PLAT-101', '10101'], ['LEGAL-7', '10107'], ['MKT-3', '10103']]);
const page = {
  id: '9001',
  version: 4,
  subjectKey: 'LEGAL-7',
  adf: {
    type: 'doc',
    content: [
      { type: 'heading', content: [{ type: 'text', text: 'Legal review policy' }] },
      { type: 'paragraph', content: [{ type: 'text', text: 'Reviews require a minimum of ten calendar days after engineering completion (PLAT-101).' }] },
      { type: 'paragraph', content: [{ type: 'text', text: 'Security review takes at least 5 business days after code freeze.' }] },
      { type: 'extension', attrs: { extensionKey: `abc/${MACRO_KEY}`, localId: 'm-1', parameters: { guestParams: { kind: 'PRECEDENCE', fromKey: 'PLAT-101', fromPoint: 'finish', toKey: 'LEGAL-7', toPoint: 'finish', value: 10, strength: 'NEGOTIABLE', flex: 3, cost: 1, ownerAccountId: 'acct-legal' } } } },
      { type: 'extension', attrs: { extensionKey: `abc/${MACRO_KEY}`, localId: 'm-2', parameters: { guestParams: { kind: 'PRECEDENCE', fromKey: 'NOPE-1', toKey: 'LEGAL-7', value: 3 } } } },
    ],
  },
};

test('macros: structured commitments with page + issue anchors; unresolved subjects reported', () => {
  const m = mapMacros(page, keyToId);
  assert.equal(m.updates.length, 1);
  const c = m.updates[0].commitment;
  assert.deepEqual(c.subject, { from: 'e:10101:f', to: 'e:10107:f' });
  assert.equal(c.strength, 'NEGOTIABLE');
  assert.equal(c.flex, 3);
  assert.equal(c.src, 'i:10101,i:10107,p:9001');
  assert.equal(m.updates[0].ownerId, 'acct-legal');
  assert.equal(m.invalid[0].reason, 'NEEDS_SUBJECT');
});

test('text readings: unconfirmed, quote + context fingerprints, unresolved ones need attention', () => {
  assert.match(adfText(page.adf), /^Legal review policy\.\nReviews require/);
  const r = mapReadings(page, keyToId);
  assert.equal(r.updates.length, 1);
  const u = r.updates[0];
  assert.equal(u.commitment.status, 'UNCONFIRMED');
  assert.equal(u.commitment.value, 10);
  assert.deepEqual(u.commitment.subject, { from: 'e:10101:f', to: 'e:10107:f' });
  assert.ok(u.fingerprint && u.contextHash);
  assert.equal(r.attention.length, 1);
  assert.ok(r.attention[0].flags.includes('UNSUPPORTED_UNIT'));
  assert.ok(r.attention[0].flags.includes('NEEDS_SUBJECT'));
  // Same quote, different surrounding text → same cid and fingerprint, different context hash.
  const page2 = structuredClone(page);
  page2.adf.content[0].content[0].text = 'Legal review policy (2027 edition)';
  const r2 = mapReadings(page2, keyToId);
  assert.equal(r2.updates[0].cid, u.cid);
  assert.equal(r2.updates[0].fingerprint, u.fingerprint);
  assert.notEqual(r2.updates[0].contextHash, u.contextHash);
});

test('a renamed Blocks link type is still a dependency; other types are not (generalization finding 2026-12-21)', () => {
  const linked = (type) => mapIssues([
    issue('1', 'A-1', { issuelinks: [{ id: '9', type, outwardIssue: { id: '2', key: 'A-2' } }] }),
    issue('2', 'A-2', { issuelinks: [{ id: '9', type, inwardIssue: { id: '1', key: 'A-1' } }] }),
  ]).updates.filter((u) => u.cid === 'jl:9' && !u.absent);
  assert.equal(linked({ name: 'Dependency', inward: 'is blocked by', outward: 'blocks' }).length, 1);
  assert.deepEqual(linked({ name: 'Dependency', inward: 'is blocked by', outward: 'blocks' })[0].commitment.subject, { from: 'e:1:f', to: 'e:2:s' });
  assert.equal(linked({ name: 'Blocks' }).length, 1);
  assert.equal(linked({ name: 'Relates', inward: 'relates to', outward: 'relates to' }).length, 0);
  assert.equal(linked({ name: 'Cloners', inward: 'is cloned by', outward: 'clones' }).length, 0);
});

test('policy pages: date pickers, smart links, task items are read; UTF-8 is not an issue key (2026-12-21)', () => {
  const adf = { type: 'doc', content: [
    { type: 'paragraph', content: [{ type: 'text', text: 'Launch of ' }, { type: 'inlineCard', attrs: { url: 'https://example.atlassian.net/browse/LEGAL-7' } }, { type: 'text', text: ' no later than ' }, { type: 'date', attrs: { timestamp: String(Date.UTC(2027, 1, 1)) } }, { type: 'text', text: '.' }] },
    { type: 'taskList', content: [{ type: 'taskItem', content: [{ type: 'text', text: 'Export files as UTF-8 by 2027-03-01' }] }] },
  ] };
  assert.match(adfText(adf), /Launch of LEGAL-7 no later than 2027-02-01\./);
  const keyToId = new Map([['LEGAL-7', '10107'], ['PLAT-101', '10101']]);
  const r = mapReadings({ id: '77', version: 1, adf, subjectKey: 'PLAT-101', ownerId: 'o' }, keyToId);
  const byQuote = (q) => r.updates.find((u) => u.commitment.source.quote.includes(q));
  assert.deepEqual(byQuote('Launch of').commitment.subject, { event: 'e:10107:f' });
  assert.equal(byQuote('Launch of').commitment.value, '2027-02-01');
  assert.deepEqual(byQuote('UTF-8').commitment.subject, { event: 'e:10101:f' }, 'UTF-8 ignored; the page subject applies');
});

test('a field missing from the response is never read as cleared (2026-12-21)', () => {
  const noTracking = { id: '5', key: 'A-5', fields: { summary: 'x', project: { key: 'A', name: 'A' }, updated: '2026-12-15T10:00:00.000+0000', duedate: null, issuelinks: [] } };
  const m = mapIssues([noTracking], { startFieldId: 'customfield_1' });
  const by = new Map(m.updates.map((u) => [u.cid, u]));
  assert.equal(by.get('j:5:est').unknown, true, 'time tracking off: unknown');
  assert.equal(by.get('j:5:start').unknown, true, 'start field not returned: unknown');
  assert.equal(by.get('j:5:due').unknown, false, 'due date returned as null: cleared');
});
