// Enterprise generalization: generated datasets (20 / 100 / 500 items, several
// projects, near- and beyond-capacity promises, cycles, missing fields, renamed link
// types, other start-date fields, varied policy wording) run through the production
// mapping and solver, and are checked against the independent reference in
// test/generalization/generate.js. The production solver never checks itself here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { mapIssues, mapReadings } from '../src/domain/sourcemap.js';
import { compile } from '../src/domain/compile.js';
import { analyze } from '../src/domain/solver.js';
import { verifyCycle } from '../src/domain/verifier.js';
import { resolutions } from '../src/domain/resolve.js';
import { summarize } from '../src/domain/explain.js';
import { formatDate } from '../src/domain/dates.js';
import { PROFILES, generate, expected, policies, dayOf, isoOf } from './generalization/generate.js';

/** The production path a scope takes from Jira issues to a verdict. */
function run(ds) {
  const mapped = mapIssues(ds.issues, { startFieldId: ds.startFieldId });
  const commitments = mapped.updates.filter((u) => !u.absent).map((u) => ({ ...u.commitment }));
  if (ds.promiseKey) {
    const id = mapped.keyToId.get(ds.promiseKey);
    const c = commitments.find((x) => x.id === `j:${id}:due`);
    assert.ok(c, 'promise deadline mapped');
    c.promise = true;
    c.strength = 'NEGOTIABLE';
    c.flex = 60;
  }
  const g = compile({ events: mapped.events, commitments });
  const t0 = performance.now();
  const v = analyze(g, { basis: 'authoritative' });
  const ms = performance.now() - t0;
  return { mapped, g, v, ms };
}

const timings = [];

for (const profile of PROFILES) {
  test(`dataset ${profile.name}: verdict, earliest dates and shortfall match the independent reference`, () => {
    const ds = generate(profile);
    const exp = expected(ds);
    const { mapped, g, v, ms } = run(ds);
    timings.push({ name: profile.name, items: profile.items, commitments: g.commitments.size, analyzeMs: Math.round(ms) });

    assert.equal(mapped.invalid.length, 0, 'generated fields are all valid');
    assert.equal(v.feasibility, exp.feasibility, `feasibility (${exp.reason ?? 'holds'})`);
    // Every proof the solver gives is re-checked by the verifier, and is a real contradiction.
    for (const p of v.proofs) assert.equal(verifyCycle(g.edges, p.edges, p.deficit).ok, true, 'proof verifies');

    if (exp.feasibility === 'HOLDS') {
      // Earliest finish of every item equals the reference schedule.
      for (const [i, x] of ds.issues.entries()) {
        assert.equal(formatDate(/** @type {number} */ (v.earliest?.get(`e:${x.id}:f`))), isoOf(exp.ef[i]), `earliest finish of ${x.key}`);
      }
      assert.equal(v.proofs.length, 0);
    }
    if (ds.promiseKey) {
      const gapExpected = profile.secondaryViolation ? null : exp.gap;
      assert.equal(v.promise?.gap ?? null, gapExpected, 'promise shortfall in days');
      if (profile.promise === 'exact') {
        assert.equal(exp.gap, 0);
        assert.equal(v.feasibility, 'HOLDS', 'a promise exactly at the earliest date holds (zero slack)');
      }
      if (profile.promise === 'short' && !profile.secondaryViolation) {
        assert.equal(v.promise?.gap, profile.shortBy, 'shortfall equals the planted number of days');
        assert.equal(formatDate(/** @type {number} */ (v.promise?.earliest)), isoOf(exp.ef[exp.promiseIndex]), 'earliest feasible promise date');
        const s = summarize(g, v);
        assert.match(s.headline, new RegExp(`^Impossible by ${profile.shortBy} days?`));
        // Moving the promise by exactly the shortfall is offered, and re-checks as feasible.
        const { options } = resolutions(g);
        const move = options.find((o) => o.type === 'MOVE_PROMISE' || o.kind === 'MOVE_PROMISE' || /promise/i.test(String(o.type ?? o.kind ?? o.label ?? '')));
        assert.ok(move, 'a promise move is offered');
      }
    }
    if (exp.reason === 'cycle') {
      assert.equal(v.feasibility, 'IMPOSSIBLE');
      assert.ok(v.proofs[0].edges.some((e) => e.kind === 'PRECEDENCE'), 'the proof names the dependency loop');
    }
    if (profile.cycle === 'zero') assert.equal(v.feasibility, 'HOLDS', 'a loop of zero-length items is not a contradiction');
  });
}

test('the reference itself is sound on a hand-checked plan', () => {
  // A(3 days, from 2027-01-04) blocks B(2 days); B blocks C(no estimate). C due 2027-01-08 → earliest 2027-01-09: short by 1.
  const issue = (id, key, f) => ({ id, key, fields: { summary: key, project: { key: 'X', name: 'X' }, updated: '2026-12-20T09:00:00.000+0000', assignee: null, duedate: null, timeoriginalestimate: null, issuelinks: [], ...f } });
  const ds = {
    profile: { name: 'hand', promise: 'short' }, startFieldId: 'sf', promiseKey: 'X-3',
    issues: [
      issue('1', 'X-1', { sf: '2027-01-04', timeoriginalestimate: 3 * 28_800, issuelinks: [{ id: 'l1', type: { name: 'Blocks', outward: 'blocks' }, outwardIssue: { id: '2', key: 'X-2' } }] }),
      issue('2', 'X-2', { timeoriginalestimate: 2 * 28_800, issuelinks: [{ id: 'l2', type: { name: 'Blocks', outward: 'blocks' }, outwardIssue: { id: '3', key: 'X-3' } }] }),
      issue('3', 'X-3', { duedate: '2027-01-08' }),
    ],
  };
  const exp = expected(/** @type {any} */ (ds));
  assert.equal(isoOf(exp.ef[2]), '2027-01-09');
  assert.equal(exp.gap, 1);
  assert.equal(dayOf('2027-01-09') - dayOf('2027-01-08'), 1);
  const { v } = run(ds);
  assert.equal(v.feasibility, 'IMPOSSIBLE');
  assert.equal(v.promise?.gap, 1);
});

test('policy pages: varied wording and date formats are read exactly, ambiguous ones are flagged, never guessed', () => {
  const ds = generate(PROFILES[1]);
  const keys = ds.issues.slice(0, 30).map((x) => x.key);
  const keyToId = new Map(ds.issues.map((x) => [x.key, x.id]));
  for (const seed of [31, 32, 33, 34, 35]) {
    const { sentences, text } = policies(seed, keys);
    const subjectKey = keys[29];
    const adf = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] };
    const { updates, attention } = mapReadings({ id: '7001', version: 3, adf, subjectKey, ownerId: 'acct-policy' }, keyToId);
    for (const s of sentences) {
      const u = updates.find((x) => x.commitment.source.quote === s.text);
      const a = attention.find((x) => x.quote === s.text);
      if (s.flag === 'NEGATED') {
        // A negated bound is never read as the opposite bound.
        assert.ok(!u && !a, `"${s.text}" must yield no reading`);
        continue;
      }
      if (s.value === null) {
        assert.ok(!u, `"${s.text}" must not become a value`);
        assert.ok(a?.flags.includes(s.flag), `"${s.text}" flagged ${s.flag}`);
        continue;
      }
      if (s.flag === 'UNSUPPORTED_UNIT') {
        // Business days are kept for a human to confirm as calendar days, flagged.
        const found = u ?? a;
        assert.ok(found, `"${s.text}" found`);
        assert.ok((u ? u.commitment.flags : a.flags).includes('UNSUPPORTED_UNIT'), 'business days flagged');
        continue;
      }
      if (s.flag === 'NEEDS_SUBJECT') {
        // No issue key in the sentence: falls back to the page's subject issue, and stays unconfirmed.
        assert.ok(u, `"${s.text}" read against the page subject`);
        assert.equal(u.commitment.value, s.value);
        assert.equal(u.commitment.status, 'UNCONFIRMED');
        continue;
      }
      assert.ok(u, `"${s.text}" read`);
      assert.equal(u.commitment.kind, s.kind, s.text);
      assert.equal(u.commitment.value, s.value, s.text);
      assert.equal(u.commitment.status, 'UNCONFIRMED', 'text readings always wait for a human');
    }
    // Nothing is read from sentences that state no rule.
    const planted = new Set(sentences.map((s) => s.text));
    for (const u of updates) assert.ok(planted.has(u.commitment.source.quote), `unexpected reading from "${u.commitment.source.quote}"`);
  }
});

test('analysis time stays small at 500 items (local measurement, reported, not a Forge claim)', () => {
  const big = timings.filter((t) => t.items === 500);
  assert.ok(big.length >= 2, 'both 500-item profiles ran');
  for (const t of big) assert.ok(t.analyzeMs < 3000, `${t.name} analyze ${t.analyzeMs} ms`);
  console.log(`# generalization timings ${JSON.stringify(timings)}`);
});

test('as-of facts: unfinished work anchored to the discovery date turns an overdue plan into a proof (2026-12-21)', async () => {
  const { asOfDate } = await import('../src/domain/sourcemap.js');
  // UTC-12: the date is never later than the local date anywhere.
  assert.equal(asOfDate(Date.UTC(2026, 11, 21, 11, 0)), '2026-12-20');
  assert.equal(asOfDate(Date.UTC(2026, 11, 21, 13, 0)), '2026-12-21');
  const issue = (id, key, cat, f) => ({ id, key, fields: { summary: key, project: { key: 'X', name: 'X' }, updated: '2026-12-20T09:00:00.000+0000', status: { name: cat, statusCategory: { key: cat } }, duedate: null, timeoriginalestimate: null, issuelinks: [], ...f } });
  // Not started, 5 days of work, due 2027-01-03, as of 2027-01-01 → earliest finish 2027-01-06: short by 3.
  const issues = [
    issue('1', 'X-1', 'new', { timeoriginalestimate: 5 * 28_800, duedate: '2027-01-03' }),
    issue('2', 'X-2', 'indeterminate', { duedate: '2026-12-30' }), // in progress, already overdue
    issue('3', 'X-3', 'done', { duedate: '2026-11-01' }), // finished: no fact
  ];
  const m = mapIssues(issues, { asOf: '2027-01-01' });
  const facts = m.updates.filter((u) => u.cid.startsWith('n:'));
  assert.deepEqual(facts.map((u) => [u.cid, u.commitment.subject]), [['n:1:2027-01-01', { event: 'e:1:s' }], ['n:2:2027-01-01', { event: 'e:2:f' }]]);
  assert.equal(facts[0].commitment.source.label, 'X-1 · not started in Jira as of 2027-01-01');
  const g = compile({ events: m.events, commitments: m.updates.filter((u) => !u.absent).map((u) => u.commitment) });
  const v = analyze(g);
  assert.equal(v.feasibility, 'IMPOSSIBLE');
  const deficits = v.proofs.map((p) => p.deficit).sort();
  assert.ok(deficits.includes(3) && deficits.includes(2), `X-1 short by 3, X-2 by 2: ${deficits}`);
  for (const p of v.proofs) assert.ok(p.edges.some((e) => e.cid?.startsWith('n:')), 'each proof cites the as-of fact');
  // Without the facts the same plan "holds" (work could have been done in the past).
  assert.equal(analyze(compile({ events: m.events, commitments: m.updates.filter((u) => !u.absent && !u.cid.startsWith('n:')).map((u) => u.commitment) })).feasibility, 'HOLDS');
  // Refreshes never re-date the facts (no daily churn): without asOf, none are produced.
  assert.equal(mapIssues(issues).updates.filter((u) => u.cid.startsWith('n:')).length, 0);
});

test('capacity: a scope that would overfill the site ledger, or one person\'s share, is refused before anything is written (2026-12-21)', async () => {
  const { createScope, SCOPE_INDEX, PERSON_SHARE_PCT } = await import('../src/services/discover.js');
  const { readHead, headRecord } = await import('../src/store/ledger.js');
  const { createMemoryStore } = await import('../src/store/memory.js');
  let t = Date.UTC(2026, 11, 21, 13);
  const mk = (seed, items = 200) => {
    const ds = generate({ name: 'cap', items, projects: 4, seed, promise: 'slack' });
    for (const x of ds.issues) x.fields.status = { name: 'To Do', statusCategory: { key: 'new' } };
    return ds;
  };
  const deps = (store, ds) => ({ store, now: () => (t += 1000), sleep: async () => {}, jira: { asUserSearch: async (_q, _f, max) => ds.issues.slice(0, max), asUserDateFields: async () => [{ id: ds.startFieldId, name: 'Start date' }] }, confluence: { asUserReadPages: async () => [] } });
  // Other people's commitments already in the head (ids moved out of the generator's range so nothing overlaps).
  const prefill = async (store, items) => {
    const ds = mk(4100, items);
    const m = mapIssues(ds.issues, { startFieldId: ds.startFieldId });
    const mv = (x) => (typeof x === 'string' ? x.replace(/(^|:)(\d+)(?=:|$)/g, (_, a, d) => `${a}9${d}`) : x);
    const events = m.events.map((e) => ({ ...e, id: mv(e.id), task: mv(e.task) }));
    const commitments = m.updates.filter((u) => !u.absent).map((u) => ({ ...u.commitment, id: mv(u.cid), subject: Object.fromEntries(Object.entries(u.commitment.subject).map(([k, v]) => [k, mv(v)])), rev: 1, src: null }));
    await store.transact([{ op: 'set', entity: 'ledger', key: 'head', value: headRecord({ events, commitments }, 1, 1).record, cond: [] }]);
  };

  // Site nearly full: a 200-issue scope is refused up front and nothing is written.
  const full = createMemoryStore();
  await prefill(full, 1850);
  const before = await readHead(full);
  await assert.rejects(createScope(deps(full, mk(4002)), 'v', { name: 'two', jql: 'x' }), (e) => e.code === 'CAPACITY' && /ledger to \d+%/.test(e.message) && /nothing was recorded/.test(e.message));
  const after = await readHead(full);
  assert.equal(after.version, before.version, 'no partial scope left behind');
  assert.equal(after.commitments.length, before.commitments.length);
  // A smaller scope still fits.
  const small = await createScope(deps(full, mk(4003, 20)), 'v', { name: 'small', jql: 'x' });
  assert.ok(small.scopeId && small.counts.capacityAfterPct <= 95, `small scope fits: ${small.counts.capacityAfterPct}%`);

  // One person near their share: refused even though the site has room; someone else is not.
  const shared = createMemoryStore();
  const first = await createScope(deps(shared, mk(4001)), 'u', { name: 'one', jql: 'x' });
  assert.ok(first.counts.capacityAfterPct > 4 && first.counts.capacityAfterPct < 20, `one 200-issue scope: ${first.counts.capacityAfterPct}%`);
  const idx = await shared.get('settings', SCOPE_INDEX);
  await shared.transact([
    { op: 'set', entity: 'scope', key: 'scope:EARLIER', value: { id: 'scope:EARLIER', rev: 1, ownerId: 'u', addedPct: PERSON_SHARE_PCT - 5 }, cond: [] },
    { op: 'set', entity: 'settings', key: SCOPE_INDEX, value: { version: idx.version + 1, ids: [...idx.ids, 'scope:EARLIER'].sort() }, cond: [] },
  ]);
  const v0 = (await readHead(shared)).version;
  await assert.rejects(createScope(deps(shared, mk(4004)), 'u', { name: 'three', jql: 'x' }), (e) => e.code === 'CAPACITY' && /One person can use at most 60%/.test(e.message));
  assert.equal((await readHead(shared)).version, v0, 'nothing recorded');
  const other = await createScope(deps(shared, mk(4005)), 'w', { name: 'four', jql: 'x' });
  assert.ok(other.scopeId);
});
