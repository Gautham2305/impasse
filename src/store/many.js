// @ts-check
/** Read many records of one entity, in batches where the store supports it. */

export const BATCH_GET_MAX = 25;
export const BATCH_CONCURRENCY = 5;

/**
 * Values in the order of `keys` (undefined where a record does not exist).
 * @param {any} store @param {string} entity @param {string[]} keys
 * @returns {Promise<any[]>}
 */
export async function getMany(store, entity, keys) {
  const chunks = [];
  for (let i = 0; i < keys.length; i += BATCH_GET_MAX) chunks.push(keys.slice(i, i + BATCH_GET_MAX));
  const got = new Array(chunks.length);
  // A few batches at a time: the same reads, without waiting for each round-trip in turn.
  let next = 0;
  const worker = async () => {
    while (next < chunks.length) {
      const at = next++;
      got[at] = store.getMany ? await store.getMany(entity, chunks[at]) : await Promise.all(chunks[at].map((k) => store.get(entity, k)));
    }
  };
  await Promise.all(Array.from({ length: Math.min(BATCH_CONCURRENCY, chunks.length) }, worker));
  return got.flat(1);
}
