// @ts-check
/** Shared helpers for product REST calls through @forge/api. Logs carry ids and codes only. */
export class SourceError extends Error {
  /** @param {string} code @param {number} status */
  constructor(code, status) {
    super(`${code} (${status})`);
    this.code = code;
    this.status = status;
  }
}

/** @param {any} res @param {string} what */
export async function json(res, what) {
  if (res.status === 404 || res.status === 410) throw new SourceError('NOT_FOUND', res.status);
  if (res.status === 401 || res.status === 403) throw new SourceError('FORBIDDEN', res.status);
  if (res.status === 429) throw new SourceError('RATE_LIMITED', res.status);
  if (!res.ok) throw new SourceError(`HTTP_${what}`, res.status);
  return res.json();
}

export const JSON_HEADERS = { Accept: 'application/json', 'Content-Type': 'application/json' };

/** Jira ids are numeric strings; never interpolate anything else into JQL. @param {string[]} ids */
export function safeIds(ids) {
  const ok = ids.filter((id) => /^\d{1,18}$/.test(id));
  if (ok.length !== ids.length) throw new SourceError('INVALID_ID', 400);
  return ok;
}
