// @ts-check
/**
 * Product triggers, the job consumer and the hourly sweep. Triggers are hints
 * only: the job re-reads the current source as the app (§9.2). Payload
 * fields used are documented for issue and page events; the issue-link event
 * shape is read defensively (UNVERIFIED until the live trigger test) and the
 * sweep catches anything missed.
 */
import { Queue } from '@forge/events';
import { createForgeStore } from '../store/forge.js';
import { onSourceHint, runJob, sweep } from '../services/worker.js';
import { reportPersonalData } from '../adapters/privacy.js';
import { log } from './deps.js';

const queue = new Queue({ key: 'impasse-work' });
const push = async (/** @type {string} */ key, /** @type {number} */ delay = 0) => {
  await queue.push({ body: { key }, ...(delay > 0 ? { delayInSeconds: Math.min(delay, 900) } : {}) });
};
const deps = () => ({ store: createForgeStore({ log }), now: () => Date.now(), sleep: (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms)), log, reportPersonalData });

/** Pure: product event → source hints. Exported for tests. @param {any} e */
export function hintsFromEvent(e) {
  const type = String(e?.eventType ?? '');
  if (e?.selfGenerated === true) return [];
  if (type.startsWith('avi:jira:') && type.endsWith(':issue') && e.issue?.id) {
    // A delete event is the only proof an issue is gone: a failed read is not.
    const deleted = type === 'avi:jira:deleted:issue';
    return [{ anchor: `i:${e.issue.id}`, version: deleted ? 'deleted' : Date.parse(e.issue.fields?.updated ?? '') || Date.now(), ...(deleted ? { deleted } : {}) }];
  }
  if (type.startsWith('avi:jira:') && type.endsWith(':issuelink')) {
    const l = e.issueLink ?? {};
    const ids = [l.sourceIssueId, l.destinationIssueId].filter((x) => x !== undefined && x !== null).map(String);
    return ids.map((id) => ({ anchor: `i:${id}`, version: `${type}:${l.id ?? ''}:${Date.now()}` }));
  }
  if (type.startsWith('avi:confluence:') && e.content?.id && e.content?.type === 'page') {
    const action = type.split(':')[2];
    const deleted = action === 'trashed' || action === 'deleted';
    // Trash and restore do not change the page version, so a repeat must not look like a duplicate.
    const at = action === 'updated' ? '' : `:${Math.floor(Date.now() / 60_000)}`;
    return [{ anchor: `p:${e.content.id}`, version: `${e.content.version?.number ?? 0}:${action}${at}`, ...(deleted ? { deleted } : {}) }];
  }
  return [];
}

/** @param {any} event */
export async function onProductEvent(event) {
  const d = deps();
  for (const h of hintsFromEvent(event)) {
    try {
      const r = await onSourceHint(d, h, push);
      // Most site events touch nothing Impasse tracks: no log line for those (log volume is billed).
      if (!('ignored' in r)) log({ event: 'hint', type: event?.eventType, ...r });
    } catch (err) {
      log({ event: 'hint_failed', type: event?.eventType, code: /** @type {any} */ (err)?.code ?? /** @type {any} */ (err)?.name });
    }
  }
}

/** Queue consumer. @param {any} event */
export async function onWork(event) {
  const key = String(event?.body?.key ?? '');
  if (!key) return;
  const r = await runJob(deps(), key, push);
  log({ event: 'job', key: key.split(':').slice(0, 2).join(':'), ...r });
}

export async function onSweep() {
  const r = await sweep(deps(), push);
  log({ event: 'sweep', ...r });
}
