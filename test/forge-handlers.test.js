// Action functions, product triggers, the job consumer and the sweep, wired to the
// in-memory world with the Forge modules replaced. NOT evidence of Forge behaviour (A7).
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { world, seedAtlas } from './support.js';

const w = world();
await seedAtlas(w);
const logged = [];
const pushed = [];
const channels = [];
mock.module('@forge/events', { namedExports: { Queue: class { async push(m) { pushed.push(m); } } } });
mock.module(new URL('../src/store/forge.js', import.meta.url).href, { namedExports: { createForgeStore: () => w.store } });
mock.module(new URL('../src/adapters/jira.js', import.meta.url).href, {
  namedExports: Object.fromEntries(['asUserVisibleIssues','asUserSearch','asUserBrowsableProjects','asUserCanEditIssue','asUserIsAdmin','asUserDateFields','asAppReadIssues','asUserResolveKeys','asUserProbeStatus','asUserReadFields','asUserEditFields','OUTBOX_PROPERTY','asAppListAppComments','asAppCommentMarker','asAppAddMarkedComment','asAppDeleteComment','asAppNewestIssueId','asAppIssueIdForKey'].map((n) => [n, async () => 200])),
});
mock.module(new URL('../src/handlers/deps.js', import.meta.url).href, {
  namedExports: {
    makeDeps: ({ accountId, channel }) => (channels.push([accountId, channel]), { ...w.deps(accountId), channel }),
    accountIdOf: (c) => c?.accountId ?? c?.principal?.accountId ?? null,
    log: (x) => logged.push(x),
  },
});
const actions = await import('../src/handlers/actions.js');
const events = await import('../src/handlers/events.js');

test('an action takes identity from the platform context; model-supplied identity is ignored', async () => {
  channels.length = 0;
  const out = await actions.listScopes({ accountId: 'sample-legal', context: { accountId: 'sample-legal' } }, { principal: { accountId: 'sample-sales' } });
  assert.equal(out.code, 'OK');
  assert.deepEqual(channels, [['sample-sales', 'mcp']]);
  const none = await actions.listScopes({ context: { accountId: 'sample-sales' } }, {});
  assert.equal(none.code, 'UNAUTHENTICATED');
});

test('the channel label is Rovo only when the platform payload names an agent', async () => {
  channels.length = 0;
  await actions.listScopes({ context: { agentId: 'a', moduleKey: 'm' } }, { accountId: 'u' });
  await actions.listScopes({ context: { moduleKey: 'm' } }, { accountId: 'u' });
  assert.deepEqual(channels.map((c) => c[1]), ['rovo', 'mcp']);
});

test('the development probe logs key names and codes, never values; production logs no probe', async () => {
  logged.length = 0;
  await actions.listScopes({ context: { cloudId: 'secret-cloud' } }, { principal: { accountId: 'secret-account' } });
  assert.deepEqual(logged.map((l) => l.event), ['action']);
  process.env.IMPASSE_DEV_HARNESS = '1';
  try {
    await actions.listScopes({ context: { cloudId: 'secret-cloud' } }, { principal: { accountId: 'secret-account' } });
  } finally {
    delete process.env.IMPASSE_DEV_HARNESS;
  }
  const probe = logged.find((l) => l.event === 's2_probe');
  assert.deepEqual([probe.principalKeys, probe.payloadContextKeys], [['accountId'], ['cloudId']]);
  assert.ok(!/secret-/.test(JSON.stringify(logged)), 'no values in logs');
});

test('product events become hints only for the sources they name; the app\'s own events are ignored', () => {
  const h = events.hintsFromEvent;
  assert.deepEqual(h({ eventType: 'avi:jira:updated:issue', issue: { id: 7, fields: { updated: '2026-12-16T00:00:00.000Z' } } }), [{ anchor: 'i:7', version: Date.parse('2026-12-16T00:00:00.000Z') }]);
  assert.deepEqual(h({ eventType: 'avi:jira:created:issuelink', issueLink: { id: 1, sourceIssueId: 2, destinationIssueId: 3 } }).map((x) => x.anchor), ['i:2', 'i:3']);
  const [t] = h({ eventType: 'avi:confluence:trashed:page', content: { id: '9', type: 'page', version: { number: 4 } } });
  assert.deepEqual([t.anchor, t.deleted], ['p:9', true]);
  assert.match(t.version, /^4:trashed:\d+$/);
  assert.deepEqual(h({ eventType: 'avi:confluence:updated:page', content: { id: '9', type: 'blogpost' } }), []);
  assert.deepEqual(h({ eventType: 'avi:jira:updated:issue', selfGenerated: true, issue: { id: 7 } }), []);
  assert.deepEqual(h(undefined), []);
});

test('an event for a tracked issue queues one refresh job; an untracked one queues nothing', async () => {
  pushed.length = 0;
  const event = { eventType: 'avi:jira:updated:issue', issue: { id: 10101, fields: { updated: '2026-12-16T00:00:00.000Z' } } };
  await events.onProductEvent(event);
  await events.onProductEvent(event);
  await events.onProductEvent({ eventType: 'avi:jira:updated:issue', issue: { id: 424242, fields: {} } });
  assert.equal(pushed.length, 1);
  assert.match(pushed[0].body.key, /^sync:i:10101:/);
});

test('the consumer ignores a message without a job key; the sweep reports what it did', async () => {
  logged.length = 0;
  await events.onWork({ body: {} });
  assert.deepEqual(logged, []);
  await events.onWork({ body: { key: 'sync:i:0:none' } });
  assert.deepEqual(logged.at(-1), { event: 'job', key: 'sync:i', skipped: true });
  await events.onSweep();
  assert.equal(logged.at(-1).event, 'sweep');
  assert.equal(typeof logged.at(-1).scheduled, 'number');
});

test('a write Jira refuses is reported as refused or not editable, never as applied', async () => {
  const { decide } = await import('../src/services/writeback.js');
  const item = { cid: 'j:1:due', issueId: '1', kind: 'due', from: '2027-01-01', to: '2027-01-05' };
  const io = (result) => ({ canEdit: async () => true, read: async () => ({ duedate: '2027-01-01' }), write: async () => result });
  assert.deepEqual(await decide(io('FORBIDDEN'), item, null), { state: 'FORBIDDEN', reason: 'WRITE_REFUSED' });
  assert.deepEqual(await decide(io('NOT_EDITABLE'), item, null), { state: 'NOT_EDITABLE', reason: 'FIELD_NOT_EDITABLE' });
  assert.deepEqual(await decide(io('OK'), { ...item, kind: 'start' }, null), { state: 'NOT_EDITABLE', reason: 'START_FIELD_UNKNOWN' });
});

test('the macro lookup says "not recorded" for a malformed or unknown macro, without listing scopes', async () => {
  const { macroStatus } = await import('../src/services/surfaces.js');
  for (const at of [{ pageId: '12; drop', localId: 'a' }, { pageId: '12', localId: '' }, { pageId: '12', localId: 'unknown' }]) {
    const r = await macroStatus(w.deps('sample-sales'), 'sample-sales', at);
    assert.deepEqual([r.recorded, r.scopes, r.basis], [false, [], 'caller_visible'], JSON.stringify(at));
  }
});
