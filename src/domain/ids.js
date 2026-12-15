// @ts-check
/** ULIDs (time-ordered, 128-bit) and canonical id helpers. */
import { randomBytes } from 'node:crypto';

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** @param {number} [now] */
export function ulid(now = Date.now()) {
  let t = '';
  let ms = now;
  for (let i = 0; i < 10; i++) {
    t = CROCKFORD[ms % 32] + t;
    ms = Math.floor(ms / 32);
  }
  const r = randomBytes(16);
  let rand = '';
  for (let i = 0; i < 16; i++) rand += CROCKFORD[r[i] % 32];
  return t + rand;
}

/** Zero-padded version for lexicographically ordered journal keys. @param {number} v */
export const versionKey = (v) => String(v).padStart(12, '0');

/** Event ids for a task. @param {string} taskId */
export const taskEvents = (taskId) => [`e:${taskId}:s`, `e:${taskId}:f`];

/**
 * Event ids a commitment touches (for component impact).
 * @param {{kind:string, subject:any}} c
 * @returns {string[]}
 */
export function touchedEvents(c) {
  const s = c.subject || {};
  if (c.kind === 'DURATION') return taskEvents(s.task);
  if (c.kind === 'RELEASE' || c.kind === 'DEADLINE') return [s.event];
  return [s.from, s.to];
}
