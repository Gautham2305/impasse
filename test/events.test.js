import { test } from 'node:test';
import assert from 'node:assert/strict';

// hintsFromEvent is pure; import it without loading @forge/events at runtime side effects.
const { hintsFromEvent } = await import('../src/handlers/events.js');

test('product events map to source hints; self-generated events are ignored', () => {
  assert.deepEqual(hintsFromEvent({ eventType: 'avi:jira:updated:issue', issue: { id: '10101', fields: { updated: '2021-01-20T16:13:59.255+1100' } } }), [{ anchor: 'i:10101', version: Date.parse('2021-01-20T16:13:59.255+1100') }]);
  assert.equal(hintsFromEvent({ eventType: 'avi:jira:deleted:issue', issue: { id: '7' } })[0].anchor, 'i:7');
  assert.deepEqual(hintsFromEvent({ eventType: 'avi:confluence:updated:page', content: { id: '9001', type: 'page', version: { number: 5 } } }), [{ anchor: 'p:9001', version: '5:updated' }]);
  assert.equal(hintsFromEvent({ eventType: 'avi:confluence:trashed:page', content: { id: '9001', type: 'page', version: { number: 5 } } })[0].version.startsWith('5:trashed:'), true);
  assert.deepEqual(hintsFromEvent({ eventType: 'avi:confluence:updated:blogpost', content: { id: '1', type: 'blogpost' } }), []);
  assert.deepEqual(hintsFromEvent({ eventType: 'avi:jira:updated:issue', selfGenerated: true, issue: { id: '1' } }), []);
  assert.deepEqual(hintsFromEvent({ eventType: 'avi:jira:created:issuelink', issueLink: { id: 5, sourceIssueId: 1, destinationIssueId: 2 } }).map((h) => h.anchor), ['i:1', 'i:2']);
  assert.deepEqual(hintsFromEvent({ eventType: 'avi:jira:created:issuelink' }), []);
});
