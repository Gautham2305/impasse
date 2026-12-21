// Reproducible, self-contained work-item datasets for the enterprise generalization
// suite. Nothing here imports production code: datasets are raw Jira-shaped issues
// (the fields Impasse reads from /rest/api/3/issue/bulkfetch) and Confluence policy
// text, and every expected answer is computed by `reference()` below with
// independent arithmetic (Date.UTC day numbers, task-level longest-path relaxation),
// never by the production solver.
//
// Profiles: small (20 items, 1 project), cross-functional (100, 4 projects),
// enterprise (500, 8 projects), plus near-capacity (promise exactly at the earliest
// feasible date), beyond-capacity (promise k days too early), circular dependencies
// (with and without work on the cycle), missing estimates, deadlines and start dates,
// non-Blocks link types, links leaving the scope, and a renamed "Blocks" type.
//
// "Capacity" here means schedule capacity (how much time the commitments leave).
// Impasse does NOT model people or resource capacity, and no test claims it does.

const DAY_MS = 86_400_000;
/** Days since 1970-01-01 via Date.UTC (deliberately not the production algorithm). */
export const dayOf = (/** @type {string} */ iso) => {
  const [y, m, d] = iso.split('-').map(Number);
  return Date.UTC(y, m - 1, d) / DAY_MS;
};
export const isoOf = (/** @type {number} */ day) => new Date(day * DAY_MS).toISOString().slice(0, 10);
/** Production's lowest accepted date, restated independently. */
export const FLOOR = dayOf('2000-01-01');

/** mulberry32, seeded. */
export function prng(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { next, int: (/** @type {number} */ lo, /** @type {number} */ hi) => lo + Math.floor(next() * (hi - lo + 1)), chance: (/** @type {number} */ p) => next() < p, pick: (/** @type {any[]} */ xs) => xs[Math.floor(next() * xs.length)] };
}

const PROJECT_POOL = [
  ['ORION', 'Platform Engineering'], ['KITE', 'Legal & Compliance'], ['FJORD', 'Field Marketing'], ['MOSS', 'Revenue Operations'],
  ['ZEST', 'Data Science'], ['QUILL', 'Documentation'], ['BRAVO', 'Customer Support'], ['NIMBUS', 'Infrastructure'],
];

/**
 * @typedef {{
 *   name: string, items: number, projects: number, seed: number,
 *   missingEstimate?: number, missingDue?: number, missingStart?: number,
 *   linkDensity?: number, promise?: 'none'|'slack'|'exact'|'short', shortBy?: number,
 *   cycle?: 'none'|'positive'|'zero', secondaryViolation?: boolean,
 *   renamedBlocks?: boolean, startFieldId?: string
 * }} Profile
 */

/** Build one dataset. Links only go from lower to higher index, so the plan is acyclic unless a cycle is planted. @param {Profile} p */
export function generate(p) {
  const r = prng(p.seed);
  const startFieldId = p.startFieldId ?? 'customfield_10015';
  const projects = PROJECT_POOL.slice(0, p.projects);
  const base = dayOf('2027-03-01') + r.int(0, 300); // a different calendar window per seed
  /** @type {any[]} */
  const issues = [];
  const idBase = 40_000 + r.int(0, 50_000);
  for (let i = 0; i < p.items; i++) {
    const [pk, pname] = projects[i % projects.length];
    const id = String(idBase + i * 7);
    const key = `${pk}-${100 + i}`;
    issues.push({
      id, key,
      fields: {
        summary: `${pname} work item ${i}`,
        project: { key: pk, name: pname },
        updated: '2026-12-20T09:00:00.000+0000',
        assignee: { accountId: `acct-${pk.toLowerCase()}-${i % 5}`, displayName: `Owner ${pk} ${i % 5}` },
        duedate: null, timeoriginalestimate: null, [startFieldId]: null, issuelinks: [],
      },
    });
  }
  const blocks = p.renamedBlocks ? { id: '10000', name: 'Dependency', inward: 'is blocked by', outward: 'blocks' } : { id: '10000', name: 'Blocks', inward: 'is blocked by', outward: 'blocks' };
  let linkId = 900_000 + r.int(0, 9_000);
  const link = (/** @type {number} */ a, /** @type {number} */ b, /** @type {any} */ type = blocks) => {
    const id = String(linkId++);
    issues[a].fields.issuelinks.push({ id, type, outwardIssue: { id: issues[b].id, key: issues[b].key } });
    issues[b].fields.issuelinks.push({ id, type, inwardIssue: { id: issues[a].id, key: issues[a].key } });
  };
  for (let i = 0; i < p.items; i++) {
    const f = issues[i].fields;
    if (!r.chance(p.missingEstimate ?? 0.1)) f.timeoriginalestimate = r.int(1, 15) * 28_800 - (r.chance(0.2) ? r.int(1, 28_000) : 0);
    if (!r.chance(p.missingStart ?? 0.6)) f[startFieldId] = isoOf(base + r.int(0, 40));
    // Dependencies: each item blocks a few later items, mostly within the same project.
    const fan = r.chance(p.linkDensity ?? 0.5) ? r.int(1, 3) : 0;
    for (let k = 0; k < fan; k++) {
      const j = i + r.int(1, Math.min(25, p.items - 1));
      if (j < p.items && j !== i) link(i, j);
    }
    if (r.chance(0.05) && i + 1 < p.items) link(i, i + 1, { id: '10003', name: 'Relates', inward: 'relates to', outward: 'relates to' });
  }
  // A link to an issue outside the scope must be ignored.
  issues[0].fields.issuelinks.push({ id: String(linkId++), type: blocks, outwardIssue: { id: '1', key: 'OUTSIDE-1' } });
  if (p.cycle && p.cycle !== 'none') {
    const a = Math.floor(p.items / 3);
    const b = a + 1;
    const c = a + 2;
    link(c, a); // a → b → c planted below, c → a closes the loop
    link(a, b);
    link(b, c);
    for (const x of [a, b, c]) issues[x].fields.timeoriginalestimate = p.cycle === 'positive' ? 2 * 28_800 : null;
  }

  // Deadlines: generous (earliest finish + slack) so the base plan holds, unless a
  // violation is planted. They are set from the reference schedule.
  const pre = reference(issues, startFieldId);
  for (let i = 0; i < p.items; i++) {
    if (!r.chance(p.missingDue ?? 0.3) && pre.ef) issues[i].fields.duedate = isoOf(pre.ef[i] + r.int(3, 30));
  }
  let promiseIndex = null;
  if (p.promise && p.promise !== 'none' && pre.ef) {
    // The promise sits on the item with the latest earliest finish (the launch).
    promiseIndex = pre.ef.indexOf(Math.max(...pre.ef));
    const ef = pre.ef[promiseIndex];
    const at = p.promise === 'exact' ? ef : p.promise === 'short' ? ef - (p.shortBy ?? 5) : ef + r.int(2, 20);
    issues[promiseIndex].fields.duedate = isoOf(at);
  }
  if (p.secondaryViolation && pre.ef) {
    // The victim's earliest finish must come from real start dates, not the year-2000
    // floor: a miss that exists only because of the floor is OUT_OF_RANGE, not IMPOSSIBLE.
    const victim = pre.ef.findIndex((x, i) => i !== promiseIndex && /** @type {number[]} */ (pre.es)[i] > FLOOR + 1000 && issues[i].fields.timeoriginalestimate);
    issues[victim].fields.duedate = isoOf(pre.ef[victim] - 1);
  }
  return { profile: p, startFieldId, issues, promiseKey: promiseIndex === null ? null : issues[promiseIndex].key };
}

/**
 * Independent reference: earliest start/finish per item by longest-path relaxation
 * over items (not events), from raw fields. Returns ef = null when the dependencies
 * contain a cycle that carries work (no finite schedule exists).
 * @param {any[]} issues
 * @param {string} startFieldId
 */
export function reference(issues, startFieldId) {
  const n = issues.length;
  const index = new Map(issues.map((x, i) => [String(x.id), i]));
  const dur = issues.map((x) => (Number.isSafeInteger(x.fields.timeoriginalestimate) && x.fields.timeoriginalestimate > 0 ? Math.ceil(x.fields.timeoriginalestimate / 28_800) : 0));
  const rel = issues.map((x) => (x.fields[startFieldId] ? dayOf(x.fields[startFieldId]) : FLOOR));
  /** @type {[number, number][]} */
  const edges = [];
  const seen = new Set();
  issues.forEach((x, i) => {
    for (const l of x.fields.issuelinks) {
      if (String(l.type?.outward ?? '').toLowerCase() !== 'blocks' || seen.has(l.id) || !l.outwardIssue) continue;
      const j = index.get(String(l.outwardIssue.id));
      if (j === undefined) continue;
      seen.add(l.id);
      edges.push([i, j]);
    }
  });
  const es = [...rel];
  let changed = true;
  let rounds = 0;
  while (changed) {
    changed = false;
    if (++rounds > n + 2) return { ef: null, es: null, dur, edges };
    for (const [a, b] of edges) {
      if (es[a] + dur[a] > es[b]) {
        es[b] = es[a] + dur[a];
        changed = true;
      }
    }
  }
  return { es, ef: es.map((s, i) => s + dur[i]), dur, edges };
}

/**
 * Expected outcome of a dataset, from the reference schedule only.
 * @param {ReturnType<typeof generate>} ds
 */
export function expected(ds) {
  const ref = reference(ds.issues, ds.startFieldId);
  if (!ref.ef) return { feasibility: 'IMPOSSIBLE', reason: 'cycle', gap: null, ef: null };
  const ef = /** @type {number[]} */ (ref.ef);
  const late = ds.issues.map((x, i) => (x.fields.duedate && ef[i] > dayOf(x.fields.duedate) ? i : -1)).filter((i) => i >= 0);
  const pi = ds.promiseKey ? ds.issues.findIndex((x) => x.key === ds.promiseKey) : -1;
  const gap = pi >= 0 ? ef[pi] - dayOf(ds.issues[pi].fields.duedate) : null;
  return { feasibility: late.length ? 'IMPOSSIBLE' : 'HOLDS', reason: late.length ? 'deadline' : null, late, gap, ef, promiseIndex: pi };
}

/**
 * Confluence policy text in varied wording and formats, with the reading each
 * sentence must produce. `value: null` means the sentence must be flagged for a
 * human, never turned into a confident value.
 * @param {number} seed
 * @param {string[]} keys issue keys available to cite
 */
export function policies(seed, keys) {
  const r = prng(seed);
  const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'];
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const fmt = (/** @type {number} */ day) => {
    const d = new Date(day * DAY_MS);
    const [y, m, dd] = [d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()];
    return r.pick([
      () => isoOf(day),
      () => `${MONTHS[m]} ${dd}, ${y}`,
      () => `${MONTHS[m].slice(0, 3)} ${dd} ${y}`,
      () => `${dd} ${MONTHS[m]} ${y}`,
      () => `${MONTHS[m]} ${dd}${dd % 10 === 1 && dd !== 11 ? 'st' : dd % 10 === 2 && dd !== 12 ? 'nd' : dd % 10 === 3 && dd !== 13 ? 'rd' : 'th'}, ${y}`,
    ])();
  };
  /** @type {{text:string, kind:string, value:number|string|null, flag?:string, key?:string}[]} */
  const out = [];
  for (let i = 0; i < 27; i++) {
    const key = r.pick(keys);
    const day = dayOf('2027-01-01') + r.int(0, 600);
    const n = r.int(1, 20);
    const count = r.chance(0.5) ? String(n) : WORDS[n];
    switch (i % 9) {
      case 0: out.push({ text: `Security review must start at least ${count} days after ${key} is complete.`, kind: 'PRECEDENCE', value: n, key }); break;
      case 1: out.push({ text: `Per the compliance standard, sign-off requires a minimum of ${count} calendar days following ${key}.`, kind: 'PRECEDENCE', value: n, key }); break;
      case 2: { const word = r.pick(['no later than', 'on or before', 'by']); out.push({ text: `${key} has to be delivered ${word} ${fmt(day)}.`, kind: 'DEADLINE', value: isoOf(day), key }); break; }
      case 3: out.push({ text: `Customer launch of ${key} must happen before ${fmt(day)}.`, kind: 'DEADLINE', value: isoOf(day - 1), key }); break;
      case 4: { const word = r.pick(['no earlier than', 'not before', 'on or after']); out.push({ text: `Work on ${key} can begin ${word} ${fmt(day)}.`, kind: 'RELEASE', value: isoOf(day), key }); break; }
      case 5: out.push({ text: `Rollout of ${key} starts after ${fmt(day)}.`, kind: 'RELEASE', value: isoOf(day + 1), key }); break;
      case 6: out.push({ text: `Translations need ${count} business days after ${key}.`, kind: 'PRECEDENCE', value: n, flag: 'UNSUPPORTED_UNIT', key }); break;
      case 7: out.push(r.chance(0.5)
        ? { text: `${key} cannot start before ${fmt(day)}.`, kind: 'RELEASE', value: isoOf(day), key }
        : { text: `${key} must not ship after ${fmt(day)}.`, kind: 'NONE', value: null, flag: 'NEGATED', key }); break;
      default: out.push({ text: `${key} must ship by ${String(r.int(1, 12)).padStart(2, '0')}/${String(r.int(1, 12)).padStart(2, '0')}/2027.`, kind: 'DEADLINE', value: null, flag: 'AMBIGUOUS_DATE', key });
    }
  }
  // Sentences that must produce nothing, and one without any issue key.
  const noise = ['Version 2.0 shipped in 2026 and the team spent 10 days on the offsite.', 'Questions? Contact the programme office.', 'Escalations are reviewed weekly.'];
  out.push({ text: 'All vendor contracts must be signed no later than 2027-06-30.', kind: 'DEADLINE', value: '2027-06-30', flag: 'NEEDS_SUBJECT' });
  return { sentences: out, text: [...out.map((s) => s.text), ...noise].sort(() => r.next() - 0.5).join(' ') };
}

/** The profiles the suite and `tools/gen-datasets.mjs` use. @type {Profile[]} */
export const PROFILES = [
  { name: 'small-20', items: 20, projects: 1, seed: 2001, promise: 'slack' },
  { name: 'cross-functional-100', items: 100, projects: 4, seed: 2002, promise: 'slack', missingEstimate: 0.25, missingDue: 0.4 },
  { name: 'enterprise-500', items: 500, projects: 8, seed: 2003, promise: 'slack', linkDensity: 0.6 },
  { name: 'near-capacity-100', items: 100, projects: 4, seed: 2004, promise: 'exact' },
  { name: 'beyond-capacity-100', items: 100, projects: 4, seed: 2005, promise: 'short', shortBy: 6 },
  { name: 'beyond-capacity-500', items: 500, projects: 8, seed: 2006, promise: 'short', shortBy: 1 },
  { name: 'circular-with-work-100', items: 100, projects: 3, seed: 2007, promise: 'none', cycle: 'positive' },
  { name: 'circular-without-work-100', items: 100, projects: 3, seed: 2008, promise: 'slack', cycle: 'zero' },
  { name: 'sparse-fields-100', items: 100, projects: 5, seed: 2009, promise: 'slack', missingEstimate: 0.7, missingDue: 0.8, missingStart: 0.95, linkDensity: 0.2 },
  { name: 'secondary-deadline-miss-100', items: 100, projects: 4, seed: 2010, promise: 'slack', secondaryViolation: true },
  { name: 'renamed-blocks-type-100', items: 100, projects: 4, seed: 2011, promise: 'short', shortBy: 3, renamedBlocks: true },
  { name: 'other-start-field-20', items: 20, projects: 2, seed: 2012, promise: 'slack', startFieldId: 'customfield_12345' },
];
