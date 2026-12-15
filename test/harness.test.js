import { test } from 'node:test';
import assert from 'node:assert/strict';
import { authorized } from '../src/handlers/harness.js';

test('dev harness fails closed without both gates', () => {
  const req = (h) => ({ headers: h === undefined ? {} : { 'x-impasse-harness': [h] } });
  const env = { IMPASSE_DEV_HARNESS: '1', IMPASSE_HARNESS_KEY: 'k'.repeat(43) };
  assert.equal(authorized(req('k'.repeat(43)), env), true);
  assert.equal(authorized(req('k'.repeat(42)), env), false);
  assert.equal(authorized(req(), env), false);
  assert.equal(authorized(req('k'.repeat(43)), { ...env, IMPASSE_DEV_HARNESS: '0' }), false);
  assert.equal(authorized(req(''), { IMPASSE_DEV_HARNESS: '1' }), false);
});
