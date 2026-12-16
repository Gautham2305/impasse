// The live adapter's batched read against a stand-in for @forge/kvs. NOT evidence of Forge behaviour (A7).
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';

const calls = { batch: [], single: [] };
const stored = new Map([['ns1:a', { d: 'A' }], ['ns1:b', { d: 'B' }]]);
mock.module('@forge/kvs', {
  namedExports: {
    kvs: {
      batchGet: async (items) => {
        calls.batch.push(items);
        // 'b' stands for an item the batch failed to return although it exists.
        return { successfulKeys: items.filter((i) => i.key === 'ns1:a').map((i) => ({ key: i.key, value: stored.get(i.key) })), failedKeys: [] };
      },
      entity: () => ({ get: async (key) => (calls.single.push(key), stored.get(key)) }),
    },
    Filter: class {},
    FilterConditions: {},
    WhereConditions: {},
  },
});
const { createForgeStore } = await import('../src/store/forge.js');

test('batched reads keep the requested order and re-read what the batch did not return', async () => {
  const store = createForgeStore({ ns: 'ns1' });
  assert.deepEqual(await store.getMany('commitment', ['b', 'a', 'gone', 'a']), ['B', 'A', undefined, 'A']);
  assert.deepEqual(calls.batch[0].map((i) => [i.entityName, i.key]), [['commitment', 'ns1:b'], ['commitment', 'ns1:a'], ['commitment', 'ns1:gone']], 'namespaced, no duplicate keys');
  assert.deepEqual(calls.single, ['ns1:b', 'ns1:gone']);
  assert.deepEqual(await store.getMany('commitment', []), []);
  assert.equal(calls.batch.length, 1, 'no request for an empty list');
});
