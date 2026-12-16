// @ts-check
/**
 * Confluence REST adapter (v2). asUser* reads are subject to space permissions
 * and page restrictions (spike S7 verifies the restricted case live).
 */
import api, { route } from '@forge/api';
import { json } from './http.js';

/** @param {string[]} ids */
function safePageIds(ids) {
  return ids.filter((id) => /^\d{1,20}$/.test(id));
}

/** Visibility oracle backend: which pages can the user view? @param {string[]} ids */
export async function asUserVisiblePages(ids) {
  const clean = safePageIds(ids);
  const ok = new Set();
  for (let i = 0; i < clean.length; i += 250) {
    const chunk = clean.slice(i, i + 250).join(',');
    const res = await api.asUser().requestConfluence(route`/wiki/api/v2/pages?id=${chunk}&limit=250`, { headers: { Accept: 'application/json' } });
    const body = await json(res, 'PAGES');
    for (const p of body.results ?? []) ok.add(String(p.id));
  }
  return ok;
}

/** @param {any} requester @param {string} id */
async function readPage(requester, id) {
  const res = await requester.requestConfluence(route`/wiki/api/v2/pages/${id}?body-format=atlas_doc_format&status=current&status=archived&status=trashed`, { headers: { Accept: 'application/json' } });
  const p = await json(res, 'PAGE');
  let adf = null;
  try {
    adf = JSON.parse(p?.body?.atlas_doc_format?.value ?? 'null');
  } catch {
    adf = null;
  }
  // ownerId: the page owner (v2), falling back to its author; owner of the page's text readings.
  const ownerId = typeof p.ownerId === 'string' && p.ownerId ? p.ownerId : typeof p.authorId === 'string' && p.authorId ? p.authorId : null;
  return { id: String(p.id), title: String(p.title ?? ''), version: Number(p?.version?.number ?? 0), status: String(p.status ?? 'current'), ownerId, adf };
}

/** Discovery as the user. @param {string[]} ids */
export async function asUserReadPages(ids) {
  return Promise.all(safePageIds(ids).slice(0, 20).map((id) => readPage(api.asUser(), id)));
}

/** Sync as the app. @param {string[]} ids */
export async function asAppReadPages(ids) {
  return Promise.all(safePageIds(ids).slice(0, 20).map((id) => readPage(api.asApp(), id)));
}
