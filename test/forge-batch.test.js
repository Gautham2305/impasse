// The live adapter's batched read against a stand-in for @forge/kvs. NOT evidence of Forge behaviour (A7).
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';

const calls = { batch: [], single: [], written: [], secrets: new Map(), fail: null, limit: 0 };
const stored = new Map([['ns1:a', { d: 'A' }], ['ns1:b', { d: 'B' }]]);
mock.module('@forge/kvs', {
  namedExports: {
    kvs: {
      batchGet: async (items) => {
        calls.batch.push(items);
        // 'b' stands for an item the batch failed to return although it exists.
        return { successfulKeys: items.filter((i) => i.key === 'ns1:a').map((i) => ({ key: i.key, value: stored.get(i.key) })), failedKeys: [] };
      },
      entity: () => ({
        get: async (key) => (calls.single.push(key), stored.get(key)),
        query: () => ({ index: () => ({ where: () => ({ limit: (n) => ((calls.limit = n), { getMany: async () => ({ results: [{ key: 'ns1:r1', value: { d: 'mine' } }, { key: 'other:r2', value: { d: 'theirs' } }] }) }) }) }) }),
      }),
      transact: () => {
        const keys = [];
        const t = {
          set: (key) => (keys.push(key), t),
          delete: (key) => (keys.push(key), t),
          check: () => t,
          execute: async () => {
            if (calls.fail) throw Object.assign(new Error('refused'), calls.fail);
            calls.written.push(...keys);
          },
        };
        return t;
      },
      setSecret: async (k, v) => void calls.secrets.set(k, v),
      getSecret: async (k) => calls.secrets.get(k),
      deleteSecret: async (k) => void calls.secrets.delete(k),
    },
    Filter: class {},
    FilterConditions: {},
    WhereConditions: { equalTo: (v) => v },
  },
});
const { createForgeStore } = await import('../src/store/forge.js');
const { TxnConflictError, StoreLimitError } = await import('../src/store/errors.js');

test('batched reads keep the requested order and re-read what the batch did not return', async () => {
  const store = createForgeStore({ ns: 'ns1' });
  assert.deepEqual(await store.getMany('commitment', ['b', 'a', 'gone', 'a']), ['B', 'A', undefined, 'A']);
  assert.deepEqual(calls.batch[0].map((i) => [i.entityName, i.key]), [['commitment', 'ns1:b'], ['commitment', 'ns1:a'], ['commitment', 'ns1:gone']], 'namespaced, no duplicate keys');
  assert.deepEqual(calls.single, ['ns1:b', 'ns1:gone']);
  assert.deepEqual(await store.getMany('commitment', []), []);
  assert.equal(calls.batch.length, 1, 'no request for an empty list');
});

test('a failed condition is a retryable conflict; any other storage error propagates', async () => {
  const store = createForgeStore({ ns: 'ns1' });
  const op = [{ op: 'set', entity: 'ledger', key: 'head', value: { version: 1 }, cond: [] }];
  calls.fail = { code: 'CONDITIONAL_CHECK_FAILED' };
  await assert.rejects(store.transact(op), TxnConflictError);
  calls.fail = { code: 'RATE_LIMIT_EXCEEDED' };
  await assert.rejects(store.transact(op), (e) => e.code === 'RATE_LIMIT_EXCEEDED' && !(e instanceof TxnConflictError));
  calls.fail = null;
  await store.transact(op);
  assert.equal(calls.written.at(-1), 'ns1:head');
});

test('transactions over the operation or record size limit are refused before any request', async () => {
  const store = createForgeStore();
  const before = calls.written.length;
  const set = (i, value) => ({ op: 'set', entity: 'settings', key: `k${i}`, value });
  await assert.rejects(store.transact(Array.from({ length: 26 }, (_, i) => set(i, { version: 1 }))), StoreLimitError);
  await assert.rejects(store.transact([set(0, { version: 1, blob: 'x'.repeat(250_000) })]), StoreLimitError);
  await store.transact([]);
  assert.equal(calls.written.length, before);
});

test('index queries are restricted to declared indexes and to the namespace; secrets are namespaced', async () => {
  const store = createForgeStore({ ns: 'ns1' });
  assert.deepEqual(await store.query('receipt', { attr: 'lifecycle', equals: 'ACTIVE', limit: 500 }), [{ key: 'r1', value: 'mine' }]);
  assert.equal(calls.limit, 100);
  await assert.rejects(store.query('receipt', { attr: 'kid', equals: 'x' }), /no index/);
  await store.setSecret('signing:k', 'v');
  assert.equal(await store.getSecret('signing:k'), 'v');
  assert.ok(calls.secrets.has('ns1:signing:k'));
  await store.deleteSecret('signing:k');
  assert.equal(calls.secrets.size, 0);
  assert.throws(() => createForgeStore({ ns: 'Bad:ns' }), /bad namespace/);
});
