import { test } from 'node:test';
import assert from 'node:assert/strict';
import { channelOf } from '../src/handlers/actions.js';

test('channel label follows measured payload shapes (label only)', () => {
  assert.equal(channelOf({ context: { accountId: 'x', agentId: 'a', cloudId: 'c', moduleKey: 'm', userAccess: {} } }), 'rovo');
  assert.equal(channelOf({ context: { cloudId: 'c', moduleKey: 'm', userAccess: {} } }), 'mcp');
  assert.equal(channelOf({}), 'mcp');
});
