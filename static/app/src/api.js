import { invoke } from '@forge/bridge';

/** Calls a resolver and normalizes failures into {ok:false, code, summary}. * @param {string} fn @param {Record<string, any>} [payload] @returns {Promise<any>}
 */
export async function call(fn, payload = {}) {
  try {
    const r = await invoke(fn, payload);
    return r ?? { ok: false, code: 'INTERNAL', summary: 'No response.' };
  } catch {
    return { ok: false, code: 'NETWORK', summary: "Couldn't reach Impasse. Check your connection and try again." };
  }
}
