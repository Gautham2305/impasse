import { invoke, view } from '@forge/bridge';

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

/**
 * The user's IANA time zone: their Atlassian profile setting, or the browser's when the
 * product doesn't say. It decides which calendar day "today" is for status facts; the
 * server validates it and uses its own clock. @returns {Promise<string|undefined>}
 */
export async function userTimeZone() {
  try {
    const ctx = await view.getContext();
    if (typeof ctx?.timezone === 'string' && ctx.timezone) return ctx.timezone;
  } catch { /* fall through to the browser */ }
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return undefined; }
}
