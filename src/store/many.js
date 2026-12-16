// @ts-check
/** Read many records of one entity, in batches where the store supports it. */

export const BATCH_GET_MAX = 25;

/**
 * Values in the order of `keys` (undefined where a record does not exist).
 * @param {any} store @param {string} entity @param {string[]} keys
 * @returns {Promise<any[]>}
 */
export async function getMany(store, entity, keys) {
  const out = [];
  for (let i = 0; i < keys.length; i += BATCH_GET_MAX) {
    const chunk = keys.slice(i, i + BATCH_GET_MAX);
    out.push(...(store.getMany ? await store.getMany(entity, chunk) : await Promise.all(chunk.map((k) => store.get(entity, k)))));
  }
  return out;
}
