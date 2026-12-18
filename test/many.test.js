import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getMany, BATCH_CONCURRENCY } from '../src/store/many.js';

test('batched reads keep key order and run a bounded number of batches at once', async () => {
  let active = 0;
  let peak = 0;
  const store = {
    getMany: async (_e, keys) => {
      peak = Math.max(peak, ++active);
      await new Promise((r) => setTimeout(r, keys[0] === 'k0' ? 15 : 1)); // the first batch finishes last
      active--;
      return keys.map((k) => (k === 'k7' ? undefined : k.toUpperCase()));
    },
  };
  const keys = Array.from({ length: 411 }, (_, i) => `k${i}`);
  const got = await getMany(store, 'commitment', keys);
  assert.deepEqual(got, keys.map((k) => (k === 'k7' ? undefined : k.toUpperCase())));
  assert.equal(peak, BATCH_CONCURRENCY);
  assert.deepEqual(await getMany(store, 'commitment', []), []);
});
