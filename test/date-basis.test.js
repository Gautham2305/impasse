// Which day "today" is for status facts. Live defect of 2026-12-22: an analysis created
// on December 22 in India recorded December 21, with nothing saying whose day that was.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { asOfDay, mapIssues } from '../src/domain/sourcemap.js';
import { discoverPreview, createScope } from '../src/services/discover.js';
import { createMemoryStore } from '../src/store/memory.js';

const at = (h, m = 0) => Date.UTC(2026, 11, 22, h, m);

test('the day is the one the user is living in, with its UTC offset', () => {
  // 11:30 in India on December 22 is 06:00 UTC; UTC-12 still reads December 21.
  assert.deepEqual(asOfDay(at(6), 'Asia/Kolkata'), { date: '2026-12-22', basis: 'UTC+05:30' });
  assert.deepEqual(asOfDay(at(6), 'America/Los_Angeles'), { date: '2026-12-21', basis: 'UTC-08:00' });
  // Either side of midnight, in both directions from UTC.
  assert.equal(asOfDay(at(18, 29), 'Asia/Kolkata').date, '2026-12-22');
  assert.equal(asOfDay(at(18, 30), 'Asia/Kolkata').date, '2026-12-23');
  assert.deepEqual(asOfDay(at(0), 'UTC'), { date: '2026-12-22', basis: 'UTC' });
  assert.equal(asOfDay(Date.UTC(2026, 6, 1), 'America/New_York').basis, 'UTC-04:00', 'daylight saving is the zone’s own');
});

test('a missing or bad zone falls back to the date reached everywhere, and says so', () => {
  for (const z of [undefined, null, '', 'Not/AZone', 'x'.repeat(200), 5, '<b>', { a: 1 }]) {
    assert.deepEqual(asOfDay(at(6), z), { date: '2026-12-21', basis: 'UTC-12:00, the earliest date worldwide' });
  }
});

const issue = { id: '1', key: 'X-1', fields: { summary: 'Build', project: { key: 'X', name: 'X' }, updated: '2026-12-20T09:00:00.000+0000', status: { name: 'To Do', statusCategory: { key: 'new' } }, duedate: '2027-02-01', timeoriginalestimate: null, issuelinks: [] } };

test('the date and its basis are previewed, written on the fact and kept with the analysis', async () => {
  const store = createMemoryStore();
  const deps = { store, now: () => at(6), sleep: async () => {}, jira: { asUserSearch: async () => [issue], asUserDateFields: async () => [] }, confluence: { asUserReadPages: async () => [] } };
  const def = { name: 'Dates', jql: 'project = X', timeZone: 'Asia/Kolkata' };
  const p = await discoverPreview(deps, def);
  assert.equal(p.counts.asOf, '2026-12-22');
  assert.equal(p.counts.asOfBasis, 'UTC+05:30');
  const fact = p.updates.find((u) => u.cid.startsWith('n:'));
  assert.equal(fact.commitment.value, '2026-12-22');
  assert.equal(fact.commitment.source.label, 'X-1 · not started in Jira as of 2026-12-22 (UTC+05:30)');
  const { scopeId } = await createScope(deps, 'me', def);
  assert.deepEqual((await store.get('scope', scopeId)).definition.asOf, { date: '2026-12-22', basis: 'UTC+05:30' });
  assert.ok(!JSON.stringify(await store.get('scope', scopeId)).includes('Kolkata'), 'only the offset is stored, not the place');
  const off = await discoverPreview(deps, { ...def, asOf: false });
  assert.deepEqual([off.counts.asOf, off.counts.asOfBasis, off.counts.notDoneAsOf], [null, null, 0]);
});

test('long titles end at a word with an ellipsis, short ones are kept whole', () => {
  const label = (summary) => mapIssues([{ ...issue, fields: { ...issue.fields, summary } }]).events.find((e) => e.kind === 'finish').label;
  assert.equal(label('Atlas 2.0 legal review and approval'), 'X-1 Atlas 2.0 legal review and approval');
  const long = label('Confirm regional data residency wording '.repeat(6));
  assert.ok(long.length <= 124 && long.endsWith('…') && /(Confirm|regional|data|residency|wording)…$/.test(long), long);
});
