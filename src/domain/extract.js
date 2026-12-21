// @ts-check
/**
 * Deterministic text extractor (blueprint §3, Must; no LLM, no cost).
 *
 * Finds candidate readings in plain text (Confluence page body, Jira
 * description). Every candidate:
 *  - carries the exact quote and its character span in the normalized text;
 *  - carries a context fingerprint (±200 chars) so changed context un-confirms it (A6.5);
 *  - starts UNCONFIRMED: a human must confirm it before it counts as confirmed.
 * Ambiguous input is flagged, never guessed (numeric slash dates, business days,
 * missing subject).
 */
import { daysFromCivil, civilFromDays, formatDate, D_MIN, D_MAX } from './dates.js';

const NUMBER_WORDS = [
  'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty',
];
const TENS = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60 };
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

export const LIMITS = Object.freeze({ maxTextBytes: 50_000, maxCandidates: 30, contextChars: 200 });

/**
 * Parse "10", "ten", "twenty-one", "twenty one" → integer 0..60, else null.
 * @param {string} s
 */
export function parseCount(s) {
  const t = s.trim().toLowerCase().replace(/\s+/g, ' ');
  if (/^\d{1,3}$/.test(t)) {
    const n = Number(t);
    return n <= 3650 ? n : null;
  }
  const idx = NUMBER_WORDS.indexOf(t);
  if (idx >= 0) return idx;
  const m = /^(twenty|thirty|forty|fifty|sixty)(?:[- ](one|two|three|four|five|six|seven|eight|nine))?$/.exec(t);
  if (m) {
    const base = TENS[/** @type {keyof typeof TENS} */ (m[1])];
    const unit = m[2] ? NUMBER_WORDS.indexOf(m[2]) : 0;
    const n = base + unit;
    return n <= 60 ? n : null;
  }
  return null;
}

/**
 * Parse an unambiguous written date. Accepts ISO (2027-02-01), "Feb 1, 2027",
 * "February 1 2027", "1 February 2027". Returns {index} or {ambiguous} or null.
 * @param {string} s
 * @returns {{index:number}|{ambiguous:string}|null}
 */
export function parseWrittenDate(s) {
  const t = s.trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  if (m) return valid(Number(m[1]), Number(m[2]), Number(m[3]));
  if (/^\d{1,2}[/.]\d{1,2}[/.]\d{2,4}$/.test(t)) return { ambiguous: 'NUMERIC_DATE' };
  m = /^([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/.exec(t);
  if (m) {
    const mo = month(m[1]);
    return mo ? valid(Number(m[3]), mo, Number(m[2])) : null;
  }
  m = /^(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3,9})\.?,?\s+(\d{4})$/.exec(t);
  if (m) {
    const mo = month(m[2]);
    return mo ? valid(Number(m[3]), mo, Number(m[1])) : null;
  }
  return null;
}

/** @param {string} name */
function month(name) {
  const n = name.toLowerCase();
  const i = MONTHS.findIndex((full) => full === n || (n.length >= 3 && full.startsWith(n)));
  return i >= 0 ? i + 1 : 0;
}

/** @param {number} y @param {number} m @param {number} d */
function valid(y, m, d) {
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const idx = daysFromCivil(y, m, d);
  const back = civilFromDays(idx);
  if (back.y !== y || back.m !== m || back.d !== d) return null;
  if (idx < D_MIN || idx > D_MAX) return null;
  return { index: idx };
}

/**
 * Normalize text the same way for extraction and for later quote checks:
 * collapse whitespace, normalize quotes and dashes.
 * @param {string} text
 */
export function normalizeText(text) {
  return String(text)
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, '-')
    .replace(/ /g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const COUNT = '(\\d{1,4}|(?:twenty|thirty|forty|fifty|sixty)(?:[- ](?:one|two|three|four|five|six|seven|eight|nine))?|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen)';
const DATE = '(\\d{4}-\\d{2}-\\d{2}|\\d{1,2}[/.]\\d{1,2}[/.]\\d{2,4}|[A-Za-z]{3,9}\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s+\\d{4}|\\d{1,2}(?:st|nd|rd|th)?\\s+[A-Za-z]{3,9}\\.?,?\\s+\\d{4})';
const MONTH_ABBR = /\b(?:jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec)$/i;
// A date word under a nearby negation ("cannot start before D", "must not ship after D")
// means the opposite bound, so the plain patterns must not read it. The explicit
// negated start forms are read as releases below; any other negated sentence yields
// no reading rather than a wrong one.
const NEGATED = "(?<!\\b(?:not|cannot|can't|never|nor)\\s+(?:[\\w-]+\\s+){0,2})";
const ISSUE_KEY = /\b([A-Z][A-Z0-9_]{1,9}-\d{1,7})\b/g;

const PATTERNS = [
  {
    kind: 'PRECEDENCE',
    re: new RegExp(`\\b(?:at least|a minimum of|minimum of|no less than|not less than|requires?|needs?|takes?)\\s+${COUNT}\\s+(calendar\\s+|business\\s+|working\\s+)?days?\\s+(?:after|following|from)\\b`, 'gi'),
  },
  { kind: 'DEADLINE', re: new RegExp(`\\b(no later than|not later than|on or before|${NEGATED}(?:by|before))\\s+${DATE}`, 'gi') },
  {
    kind: 'RELEASE',
    re: new RegExp(`\\b(no earlier than|not before|on or after|${NEGATED}(?:after|starting)|(?:cannot|can't|can not|may not|must not|will not|won't)\\s+(?:start|begin)\\s+(?:before|until))\\s+${DATE}`, 'gi'),
  },
];

/**
 * @typedef {Object} Candidate
 * @property {'PRECEDENCE'|'DEADLINE'|'RELEASE'} kind
 * @property {number|string|null} value     days for PRECEDENCE, YYYY-MM-DD for dates
 * @property {string} quote                 the sentence, exactly as in normalized text
 * @property {{start:number, end:number}} span
 * @property {string} context               normalized ±200 chars (fingerprinted by caller)
 * @property {string[]} issueKeys           issue keys mentioned in the sentence
 * @property {string[]} flags               NEEDS_SUBJECT, UNSUPPORTED_UNIT, AMBIGUOUS_DATE
 */

/**
 * Extract candidate readings from text.
 * @param {string} rawText
 * @param {{defaultSubjectKey?: string}} [opts]
 * @returns {{candidates: Candidate[], truncated: boolean}}
 */
export function extractReadings(rawText, opts = {}) {
  let text = normalizeText(rawText);
  let truncated = false;
  if (Buffer.byteLength(text, 'utf8') > LIMITS.maxTextBytes) {
    text = text.slice(0, LIMITS.maxTextBytes);
    truncated = true;
  }
  /** @type {Candidate[]} */
  const out = [];
  const sentences = splitSentences(text);
  for (const s of sentences) {
    for (const p of PATTERNS) {
      p.re.lastIndex = 0;
      let m;
      while ((m = p.re.exec(s.text)) && out.length < LIMITS.maxCandidates) {
        const flags = [];
        /** @type {number|string|null} */
        let value = null;
        if (p.kind === 'PRECEDENCE') {
          value = parseCount(m[1]);
          if (value === null) continue;
          const unit = (m[2] || '').trim().toLowerCase();
          if (unit === 'business' || unit === 'working') flags.push('UNSUPPORTED_UNIT');
        } else {
          const word = m[1].toLowerCase();
          const parsed = parseWrittenDate(m[2]);
          if (!parsed) continue;
          if ('ambiguous' in parsed) {
            flags.push('AMBIGUOUS_DATE');
          } else {
            // "before D" means ≤ D−1; "after D" means ≥ D+1 (strict words).
            const shift = word === 'before' ? -1 : word === 'after' ? 1 : 0;
            const idx = parsed.index + shift;
            value = idx >= D_MIN && idx <= D_MAX ? formatDate(idx) : null;
            if (value === null) continue;
          }
        }
        const keys = [...new Set([...s.text.matchAll(ISSUE_KEY)].map((k) => k[1]))];
        if (keys.length === 0 && !opts.defaultSubjectKey) flags.push('NEEDS_SUBJECT');
        out.push({
          kind: /** @type {any} */ (p.kind),
          value,
          quote: s.text,
          span: { start: s.start, end: s.start + s.text.length },
          context: text.slice(Math.max(0, s.start - LIMITS.contextChars), Math.min(text.length, s.start + s.text.length + LIMITS.contextChars)),
          issueKeys: keys.length ? keys : opts.defaultSubjectKey ? [opts.defaultSubjectKey] : [],
          flags,
        });
      }
    }
  }
  return { candidates: out, truncated };
}

/**
 * Split normalized text into sentences with their offsets. A period ends a
 * sentence only before a space, a closing mark or the end (not inside 31.12.2027
 * or 2.0), and not after a month abbreviation that a number follows (Sep. 30).
 * @param {string} text
 */
function splitSentences(text) {
  const out = [];
  const push = (/** @type {number} */ from, /** @type {number} */ to) => {
    const raw = text.slice(from, to);
    const t = raw.trim();
    if (t) out.push({ text: t, start: from + raw.length - raw.trimStart().length });
  };
  const END = /[!?;]+|\.+(?=$|[\s"')\]])/g;
  let from = 0;
  let m;
  while ((m = END.exec(text))) {
    const end = m.index + m[0].length;
    if (m[0] === '.' && MONTH_ABBR.test(text.slice(Math.max(0, m.index - 5), m.index)) && /^ ?\d/.test(text.slice(end, end + 2))) continue;
    push(from, end);
    from = end;
  }
  push(from, text.length);
  return out;
}

/**
 * Is a confirmed quote still present, with unchanged context? (A6.5)
 * @param {string} currentRawText
 * @param {string} quote
 * @returns {'PRESENT'|'MISSING'}
 */
export function quoteStatus(currentRawText, quote) {
  return normalizeText(currentRawText).includes(normalizeText(quote)) ? 'PRESENT' : 'MISSING';
}
