// @ts-check
/**
 * The commitment model: kinds, statuses and strict validation.
 *
 * A commitment is one typed promise. Every commitment compiles to exactly one
 * difference-constraint edge (see compile.js), which is what lets every line of
 * a proof cite exactly one source.
 */
import { parseDate, parseDays, LIMITS } from './dates.js';

/** @typedef {'RELEASE'|'DEADLINE'|'DURATION'|'PRECEDENCE'|'MAX_GAP'} Kind */
/** @typedef {'CONFIRMED'|'UNCONFIRMED'|'DISMISSED'|'SOURCE_DELETED'} Status */

/**
 * @typedef {Object} EventDef
 * @property {string} id      e.g. "e:10001:s", "e:10001:f", "m:01H..."
 * @property {string} label   human label, e.g. "PLAT-101 Engineering complete"
 * @property {'start'|'finish'|'milestone'} kind
 * @property {string} [task]  task id shared by a start/finish pair
 * @property {string} [lane]  team/lane label used by the canvas
 */

/**
 * @typedef {Object} Commitment
 * @property {string} id                canonical, scope-independent id (blueprint §3)
 * @property {Kind} kind
 * @property {{event?:string, from?:string, to?:string, task?:string}} subject
 * @property {string|number} value      date string for RELEASE/DEADLINE, days otherwise
 * @property {'HARD'|'NEGOTIABLE'} strength
 * @property {number} [flex]            days the edge weight may increase (lever range)
 * @property {number} [cost]            owner-declared cost per negotiated day (default 1)
 * @property {Status} status
 * @property {boolean} [promise]        DEADLINE that is the scope's promise
 * @property {{accountId?:string, name?:string, team?:string}} [owner]
 * @property {{type:string, ref:string, version?:string|number, label?:string, url?:string, quote?:string}} [source]
 * @property {string} [label]
 * @property {number} [rev]
 */

export const KINDS = /** @type {const} */ (['RELEASE', 'DEADLINE', 'DURATION', 'PRECEDENCE', 'MAX_GAP']);
export const ACTIVE_STATUSES = new Set(['CONFIRMED', 'UNCONFIRMED']);
export const ALL_STATUSES = new Set(['CONFIRMED', 'UNCONFIRMED', 'DISMISSED', 'SOURCE_DELETED']);

/** Thrown when a commitment fails validation. */
export class InvalidCommitmentError extends Error {
  /** @param {string} code @param {string} message */
  constructor(code, message) {
    super(message);
    this.name = 'InvalidCommitmentError';
    this.code = code;
  }
}

/**
 * Validate a commitment and return its normalized numeric value.
 * - RELEASE / DEADLINE: day index of the date
 * - DURATION: days (0..3650)
 * - PRECEDENCE: lag in days (-365..3650; negative = allowed overlap)
 * - MAX_GAP: days (0..3650)
 * @param {Commitment} c
 * @param {Set<string>} eventIds  ids of events that exist in the model
 * @returns {{value:number, flex:number, cost:number}}
 */
export function validateCommitment(c, eventIds) {
  if (!c || typeof c !== 'object') throw new InvalidCommitmentError('INVALID', 'Commitment must be an object');
  if (typeof c.id !== 'string' || c.id.length === 0 || c.id.length > 120) {
    throw new InvalidCommitmentError('INVALID_ID', 'Commitment id must be a non-empty string up to 120 characters');
  }
  if (!KINDS.includes(/** @type {any} */ (c.kind))) throw new InvalidCommitmentError('INVALID_KIND', `Unknown kind "${String(c.kind)}"`);
  if (!ALL_STATUSES.has(c.status)) throw new InvalidCommitmentError('INVALID_STATUS', `Unknown status "${String(c.status)}"`);
  if (c.strength !== 'HARD' && c.strength !== 'NEGOTIABLE') throw new InvalidCommitmentError('INVALID_STRENGTH', 'Strength must be HARD or NEGOTIABLE');

  const flex = c.strength === 'NEGOTIABLE' ? parseDays(c.flex ?? 0, LIMITS.flex[0], LIMITS.flex[1], 'Flexibility') : 0;
  const cost = parseDays(c.cost ?? 1, LIMITS.cost[0], LIMITS.cost[1], 'Cost per day');

  const needEvent = (/** @type {string|undefined} */ id, /** @type {string} */ role) => {
    if (typeof id !== 'string' || !eventIds.has(id)) throw new InvalidCommitmentError('UNKNOWN_EVENT', `Unknown ${role} event "${String(id)}"`);
  };

  let value;
  switch (c.kind) {
    case 'RELEASE':
    case 'DEADLINE':
      needEvent(c.subject?.event, 'subject');
      value = parseDate(c.value);
      break;
    case 'DURATION': {
      const task = c.subject?.task;
      needEvent(`e:${task}:s`, 'start');
      needEvent(`e:${task}:f`, 'finish');
      value = parseDays(c.value, LIMITS.duration[0], LIMITS.duration[1], 'Duration');
      break;
    }
    case 'PRECEDENCE':
      needEvent(c.subject?.from, 'predecessor');
      needEvent(c.subject?.to, 'successor');
      if (c.subject.from === c.subject.to) throw new InvalidCommitmentError('SELF_REFERENCE', 'A precedence must link two different events');
      value = parseDays(c.value, LIMITS.lag[0], LIMITS.lag[1], 'Lag');
      break;
    case 'MAX_GAP':
      needEvent(c.subject?.from, 'first');
      needEvent(c.subject?.to, 'second');
      if (c.subject.from === c.subject.to) throw new InvalidCommitmentError('SELF_REFERENCE', 'A gap must link two different events');
      value = parseDays(c.value, LIMITS.gap[0], LIMITS.gap[1], 'Gap');
      break;
    default:
      throw new InvalidCommitmentError('INVALID_KIND', 'Unknown kind');
  }
  if (c.promise && c.kind !== 'DEADLINE') throw new InvalidCommitmentError('INVALID_PROMISE', 'Only a deadline can be a promise');
  return { value, flex, cost };
}
