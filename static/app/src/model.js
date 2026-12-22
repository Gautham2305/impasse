// Pure presentation logic for the Custom UI: everything shown is derived from the
// solver's structured output (no verdict, date or count is written into a view).
// Plain JS so node tests can import it (test/ui-model.test.js).
import { parseDate, labelDate, formatDate } from '../../../src/domain/dates.js';

export { parseDate, labelDate, formatDate };

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const days = (n) => plural(n, 'day');

/**
 * The verdict in plain language, from summarize()'s structured fields.
 * gapDays = earliest feasible − promised: > 0 short, 0 exact, < 0 spare.
 * @param {any} v verdict (summarize output)
 * @returns {any}
 */
export function verdictSummary(v) {
  const p = v?.promise ?? null;
  const label = p?.milestoneLabel || 'the promised milestone';
  const gap = p && typeof p.gapDays === 'number' ? p.gapDays : null;
  const notes = [];
  const unconfirmed = v?.dependsOnUnconfirmed?.length ?? 0;
  if (unconfirmed) notes.push(`This depends on ${plural(unconfirmed, 'reading')} from page text that ${unconfirmed === 1 ? 'is' : 'are'} not confirmed yet.`);
  const unreadable = (v?.missingSources?.length ?? 0) + (v?.invalid?.length ?? 0);
  if (unreadable) notes.push(`${plural(unreadable, 'source')} couldn't be read, so ${unreadable === 1 ? 'it is' : 'they are'} not part of this result.`);
  const base = { promised: p?.promised ?? null, earliest: p?.earliestProvable ?? null, label, gap, notes };

  if (v?.feasibility === 'OUT_OF_RANGE') {
    return { ...base, state: 'range', tone: 'warning', status: 'Out of range', title: 'Some dates fall outside what Impasse can check', sentence: 'Impasse checks dates from 2000 to 2100. Change the commitments that push dates outside that range.' };
  }
  if (v?.feasibility === 'IMPOSSIBLE') {
    if (p && p.earliestProvable && gap !== null && gap > 0) {
      return {
        ...base, state: 'conflict', tone: 'danger', status: 'Conflict', short: gap,
        title: 'This promise can’t be kept',
        sentence: `Under the modeled commitments, the earliest feasible date for ${label} is ${p.earliestProvable}: ${days(gap)} after the promised ${p.promised}.`,
      };
    }
    return {
      ...base, state: 'contradiction', tone: 'danger', status: 'Conflict',
      title: 'These commitments contradict each other',
      sentence: 'No schedule satisfies every commitment you can view, whatever the promised date. The proof below shows which ones collide.',
    };
  }
  if (p && p.earliestProvable && gap !== null) {
    return {
      ...base, state: 'feasible', tone: 'success', status: 'Feasible', spare: gap < 0 ? -gap : 0,
      title: 'Your promise is mathematically feasible',
      sentence: gap < 0
        ? `${capital(label)} can be ready as early as ${p.earliestProvable}, ${days(-gap)} before the promised ${p.promised}.`
        : `The earliest feasible date for ${label} is the promised ${p.promised} itself, with no days to spare.`,
    };
  }
  return {
    ...base, state: 'consistent', tone: 'success', status: 'Feasible',
    title: 'These commitments can all hold together',
    sentence: 'No date in this analysis is marked as the promise, so Impasse checked that the commitments are consistent with each other.',
  };
}

const capital = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);

/** Task id of an event id like e:10101:f. @param {string} ev */
export const taskOf = (ev) => /^e:(.+):[sf]$/.exec(ev ?? '')?.[1] ?? null;

/**
 * The teams along the proof, in order (e.g. Engineering → Legal → Marketing → Sales).
 * Each proof line binds a later event (edge.from) to an earlier one (edge.to).
 * @param {any} proof @param {any} canvas
 */
export function chainOf(proof, canvas) {
  if (!proof || !canvas) return [];
  const edge = new Map((canvas.edges ?? []).map((e) => [e.cid, e]));
  const row = new Map((canvas.rows ?? []).map((r) => [r.id, r]));
  const out = [];
  for (const l of proof.lines ?? []) {
    const e = l.commitmentId ? edge.get(l.commitmentId) : null;
    if (!e) continue;
    for (const t of [taskOf(e.to), taskOf(e.from)]) {
      const r = t ? row.get(t) : null;
      if (!r) continue;
      const name = r.lane || r.label;
      if (out[out.length - 1] !== name) out.push(name);
    }
  }
  return out.filter((n, i) => out.indexOf(n) === i);
}

/**
 * A commitment's value in words, as the user would say it.
 * @param {string} kind @param {any} value
 */
export function valueText(kind, value) {
  if (value === null || value === undefined) return '—';
  switch (kind) {
    case 'DEADLINE':
    case 'RELEASE':
      return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? labelDate(parseDate(value)) : String(value);
    case 'DURATION':
      return days(Number(value));
    case 'MAX_GAP':
      return `at most ${days(Number(value))}`;
    case 'PRECEDENCE': {
      const n = Number(value);
      if (n < 0) return `${days(-n)} of overlap`;
      if (n === 0) return 'right after';
      return `${days(n)} after`;
    }
    default:
      return String(value);
  }
}

/** What a commitment's value limits, as a short prefix to the value. */
export const KIND_TEXT = { DEADLINE: 'Finish by', RELEASE: 'Not before', DURATION: 'Takes at least', PRECEDENCE: 'Follows', MAX_GAP: 'Gap' };

/**
 * Short names for the work in one analysis: task id to { name, key }. The issue key is
 * split off, and a prefix every work item shares ("Atlas 2.0: ") is left out.
 * @param {any[]} events model events ({ id, task, kind, label })
 */
export function shortNames(events) {
  const out = new Map();
  for (const e of events ?? []) {
    if (e.kind !== 'finish') continue;
    const m = String(e.label ?? '').match(/^([A-Z][A-Z0-9_]*-\d+)\s+(.+)$/);
    out.set(e.task, { key: m ? m[1] : null, name: m ? m[2] : String(e.label ?? e.id) });
  }
  const names = [...out.values()];
  const prefix = names[0]?.name.match(/^[^:]+:\s+/)?.[0];
  if (prefix && names.length > 1 && names.every((n) => n.name.startsWith(prefix) && n.name.length > prefix.length)) {
    for (const n of names) n.name = n.name.slice(prefix.length);
  }
  for (const n of names) n.name = n.name.charAt(0).toUpperCase() + n.name.slice(1);
  return out;
}

/**
 * A simulation control in few words: what moving it does, and to which work.
 * @param {any} c commitment ({ kind, value, subject }) @param {any[]} events model events
 */
export function leverLabel(c, events) {
  const names = shortNames(events);
  const at = (/** @type {string|undefined} */ id) => names.get((events ?? []).find((e) => e.id === id)?.task) ?? null;
  const s = c.subject ?? {};
  const one = s.task !== undefined ? names.get(s.task) ?? null : at(s.event);
  const pair = [at(s.from), at(s.to)];
  const about = pair[0] && pair[1] ? pair : one ? [one] : [];
  const n = Number(c.value);
  const title = { DEADLINE: c.promise ? 'Move the promised date later' : 'Move the due date later', RELEASE: 'Start earlier', DURATION: 'Shorten the work', MAX_GAP: 'Allow a longer gap', PRECEDENCE: n > 0 ? 'Shorten the wait' : n < 0 ? 'Allow more overlap' : 'Allow overlap' }[c.kind] ?? 'Change';
  return { title, about };
}

/** Relaxation map for an option, or null when it can't be simulated as-is. @param {any} o */
export function relaxOf(o) {
  if (o.type === 'MOVE_PROMISE') return { [o.cid]: o.days };
  if (o.type === 'SINGLE_LEVER') return { [o.cid]: o.sufficient ? o.requiredDays : o.flex };
  if (o.type === 'COMBINED' && o.feasible) return Object.fromEntries(o.changes.map((c) => [c.cid, c.days]));
  return null;
}

/** True when two relaxation maps set the same days on the same commitments. */
export function sameRelax(a, b) {
  const clean = (m) => Object.entries(m ?? {}).filter(([, d]) => d > 0).sort(([x], [y]) => (x < y ? -1 : 1));
  return JSON.stringify(clean(a)) === JSON.stringify(clean(b));
}

/* ---------- guided creation ---------- */

const PROJECT = /^[A-Z][A-Z0-9_]{0,19}$/;
const ISSUE = /^[A-Z][A-Z0-9_]{0,19}-\d{1,9}$/;

/**
 * JQL for the chosen sources. Keys are validated, never pasted through.
 * @param {{projects?:string[], issues?:string[], openOnly?:boolean}} s
 */
export function buildJql({ projects = [], issues = [], openOnly = true }) {
  const p = [...new Set(projects.filter((k) => PROJECT.test(k)))];
  const i = [...new Set(issues.filter((k) => ISSUE.test(k)))];
  const parts = [];
  if (p.length) parts.push(`project in (${p.map((k) => `"${k}"`).join(', ')})${openOnly ? ' AND statusCategory != Done' : ''}`);
  if (i.length) parts.push(`key in (${i.join(', ')})`);
  if (!parts.length) return '';
  return parts.length === 1 ? parts[0] : parts.map((x) => `(${x})`).join(' OR ');
}

/**
 * A Confluence page id from a pasted id or page link, or null.
 * @param {string} text
 */
export function parsePageRef(text) {
  const t = String(text ?? '').trim();
  if (/^\d{1,20}$/.test(t)) return t;
  const m = /\/pages\/(?:edit-v2\/|viewpage\.action\?pageId=)?(\d{1,20})(?:[/?#]|$)/.exec(t) ?? /[?&]pageId=(\d{1,20})/.exec(t);
  return m ? m[1] : null;
}

/* ---------- negotiation and receipts ---------- */

export const PROPOSAL_STATE = {
  PENDING_APPROVAL: { text: 'Waiting for approval', tone: 'info' },
  READY: { text: 'Approved, not yet accepted', tone: 'info' },
  ACCEPTED: { text: 'Accepted', tone: 'success' },
  DECLINED: { text: 'Declined', tone: 'neutral' },
  CONFLICTED: { text: 'Conflicts with a newer agreement', tone: 'danger' },
  CONFLICTED_RESTRICTED: { text: 'Conflicts with commitments you can’t view', tone: 'danger' },
  EXPIRED: { text: 'Expired', tone: 'neutral' },
  WITHDRAWN: { text: 'Withdrawn', tone: 'neutral' },
  SUPERSEDED: { text: 'Replaced by a newer revision', tone: 'neutral' },
};

/**
 * The five receipt checks, each with what it means when it passes and when not.
 * Write-back is separate and never part of validity.
 */
export const RECEIPT_CHECKS = [
  { key: 'integrity', label: 'Integrity', pass: (v) => v === 'VALID', ok: 'The signed record has not been altered since it was issued.', bad: 'The record does not match its signature. Treat it as untrustworthy.' },
  { key: 'math', label: 'Mathematical proof', pass: (v) => v === 'PROVEN', ok: 'The agreed schedule satisfies every commitment listed in the receipt.', bad: 'The recorded schedule does not satisfy its commitments.' },
  { key: 'authorization', label: 'Approvals', pass: (v) => v === 'APPROVED', ok: 'Every owner whose commitment changed approved this exact revision.', bad: 'Something changed after approval: owners need to approve again.' },
  { key: 'freshness', label: 'Freshness', pass: (v) => v === 'CURRENT', ok: 'None of its sources has changed since it was issued.', bad: 'Sources changed since it was issued, or couldn’t be checked.' },
  { key: 'lifecycle', label: 'Lifecycle', pass: (v) => v === 'ACTIVE', ok: 'Still in force: not replaced or broken by a later change.', bad: 'Replaced by a newer agreement, or the commitments no longer hold together.' },
];

/** Day counts in words for proposal changes (a negative lag is an overlap); dates stay as recorded. */
export const amount = (v) => (typeof v !== 'number' ? String(v) : v < 0 ? `${-v}-day overlap` : days(v));

/** "Dec 15, 2026" from an epoch-ms or ISO timestamp, in UTC. */
export function shortDay(t) {
  const d = new Date(t);
  if (Number.isNaN(d.getTime())) return null;
  return labelDate(Math.floor(d.getTime() / 86400000)).replace(/^\w{3}, /, '');
}
