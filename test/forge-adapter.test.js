// Unit checks of the live adapter's pure parts. NOT evidence of Forge behaviour (A7).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encode, decode, isConditionFailure } from '../src/store/forge.js';
import { ENTITIES } from '../src/store/entities.js';

test('records are stored as typed attributes plus the whole value in d', () => {
  const job = { key: 'k', state: 'RUNNING', fence: 3, jobVersion: 7, nextAt: 1765880000000, payload: { cids: ['a'] }, leaseUntil: 5 };
  const s = encode('job', job);
  assert.deepEqual(Object.keys(s).sort(), ['d', 'fence', 'jobVersion', 'nextAt', 'state']);
  assert.deepEqual(decode(s), job);
  assert.equal(decode(null), undefined);
  assert.throws(() => encode('nope', {}));
});

test('entity schema fits CE limits', () => {
  assert.ok(Object.keys(ENTITIES).length <= 20);
  for (const [name, def] of Object.entries(ENTITIES)) {
    assert.match(name, /^[a-z0-9:._-]{3,60}$/);
    assert.ok(!('d' in def.attrs));
    assert.ok(def.indexes.length <= 7);
    for (const i of def.indexes) assert.ok(i in def.attrs, `${name}.${i} indexed but not declared`);
    for (const t of Object.values(def.attrs)) assert.ok(['string', 'integer', 'float', 'boolean'].includes(t));
  }
});

test('condition-failure classification is conservative', () => {
  // shapes measured live in S1 (docs/evidence/s1-s9.jsonl)
  assert.equal(isConditionFailure({ name: 'ForgeKvsError', code: 'CONDITIONAL_CHECK_FAILED', responseDetails: { status: 400 } }), true);
  assert.equal(isConditionFailure({ name: 'ForgeKvsError', code: 'TRANSACTION_CONFLICT' }), true, 'measured in L1');
  assert.equal(isConditionFailure({ name: 'ForgeKvsError', code: 'CONTENT_TOO_LARGE', responseDetails: { status: 413 } }), false);
  assert.equal(isConditionFailure({ code: 'BAD_REQUEST', responseDetails: { status: 400 } }), false);
  assert.equal(isConditionFailure({ code: 'RATE_LIMIT_EXCEEDED', responseDetails: { status: 429 } }), false);
  assert.equal(isConditionFailure(new Error('network')), false);
});

test('live-test namespaces isolate keys and filter index results', async () => {
  const { nsKey, fromNsKey } = await import('../src/store/forge.js');
  assert.equal(nsKey(undefined, 'head'), 'head');
  assert.equal(nsKey('l1abc', 'head'), 'l1abc:head');
  assert.equal(fromNsKey('l1abc', 'l1abc:jrn:1'), 'jrn:1');
  assert.equal(fromNsKey('l1abc', 'head'), null);
  assert.equal(fromNsKey('l1abc', 'l1abd:head'), null);
  assert.equal(fromNsKey(undefined, 'head'), 'head');
});
