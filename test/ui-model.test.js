// The redesigned Custom UI's presentation logic: every verdict, date, shortfall and
// option outcome shown comes from the solver's output on the Atlas sample, never
// from text written into a view.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sampleStatus } from '../src/services/sample.js';
import { compileModel, solve } from '../static/app/src/solve.js';
import {
  verdictSummary, chainOf, relaxOf, sameRelax, buildJql, parsePageRef, valueText, leverLabel, amount, shortDay, PROPOSAL_STATE, RECEIPT_CHECKS,
} from '../static/app/src/model.js';

test('the Atlas conflict reads from the solver: Feb 1 promised, Feb 6 earliest, 5 days short', async () => {
  const s = await sampleStatus();
  const v = verdictSummary(s.verdict);
  assert.equal(v.state, 'conflict');
  assert.equal(v.status, 'Conflict');
  assert.equal(v.short, 5);
  assert.equal(v.promised, 'Mon, Feb 1, 2027');
  assert.equal(v.earliest, 'Sat, Feb 6, 2027');
  assert.match(v.sentence, /earliest feasible date for Launch is Sat, Feb 6, 2027: 5 days after the promised Mon, Feb 1, 2027/);
  assert.equal(s.canvas.promise.gapDays, 5);
  assert.deepEqual(chainOf(s.verdict.proofs[0], s.canvas), ['Engineering', 'Legal', 'Marketing', 'Sales']);
});

test('each possible solution is shown with the outcome the solver gives it', async () => {
  const s = await sampleStatus();
  const g = compileModel(s.model);
  const outcome = (o) => verdictSummary(solve(g, relaxOf(o)));
  const byType = (t) => s.options.filter((o) => o.type === t);

  const move = outcome(byType('MOVE_PROMISE')[0]);
  assert.equal(move.state, 'feasible');

  const singles = byType('SINGLE_LEVER').map((o) => ({ cid: o.cid, r: outcome(o) }));
  assert.deepEqual(singles.map((x) => [x.cid, x.r.state, x.r.short]), [
    ['c:sample-legal:policy', 'conflict', 2],  // 3 of the 5 days needed are negotiable
    ['jl:sample-2', 'conflict', 1],           // 4 of 5
  ]);

  const combined = outcome(byType('COMBINED')[0]);
  assert.equal(combined.state, 'feasible');
  assert.equal(combined.spare, 0, 'exactly on the promised date');
  assert.match(combined.sentence, /is the promised Mon, Feb 1, 2027 itself, with no days to spare/);
});

test('simulating never changes the solved base or the model it came from', async () => {
  const s = await sampleStatus();
  const before = JSON.stringify(s.model);
  const g = compileModel(s.model);
  solve(g, { 'c:sample-legal:policy': 3, 'jl:sample-2': 2 });
  assert.equal(JSON.stringify(s.model), before);
  assert.equal(verdictSummary(solve(g, {})).short, 5);
});

test('verdict states: spare days, contradiction, no promise, out of range', () => {
  const spare = verdictSummary({ feasibility: 'HOLDS', promise: { milestoneLabel: 'Launch', promised: 'Mon, Feb 8, 2027', earliestProvable: 'Mon, Feb 1, 2027', gapDays: -7 } });
  assert.deepEqual([spare.state, spare.spare], ['feasible', 7]);
  assert.match(spare.sentence, /7 days before the promised/);
  const contra = verdictSummary({ feasibility: 'IMPOSSIBLE', promise: null });
  assert.equal(contra.state, 'contradiction');
  assert.equal(verdictSummary({ feasibility: 'HOLDS', promise: null }).state, 'consistent');
  assert.equal(verdictSummary({ feasibility: 'OUT_OF_RANGE' }).state, 'range');
  const notes = verdictSummary({ feasibility: 'HOLDS', dependsOnUnconfirmed: ['a'], missingSources: ['x'], invalid: ['y'] }).notes;
  assert.equal(notes.length, 2);
  assert.match(notes[0], /1 reading from page text that is not confirmed/);
  assert.match(notes[1], /2 sources couldn't be read/);
});

test('guided sources build JQL from validated keys only', () => {
  assert.equal(buildJql({ projects: ['PLAT', 'MKT'] }), 'project in ("PLAT", "MKT") AND statusCategory != Done');
  assert.equal(buildJql({ projects: ['PLAT'], openOnly: false }), 'project in ("PLAT")');
  assert.equal(buildJql({ issues: ['LEGAL-7'] }), 'key in (LEGAL-7)');
  assert.equal(buildJql({ projects: ['PLAT'], issues: ['LEGAL-7'] }), '(project in ("PLAT") AND statusCategory != Done) OR (key in (LEGAL-7))');
  assert.equal(buildJql({ projects: ['x") OR project = "Y', 'PLAT', 'PLAT'], issues: ['1-2', 'A-1 OR'] }), 'project in ("PLAT") AND statusCategory != Done');
  assert.equal(buildJql({}), '');
});

test('pasted Confluence links and ids resolve to a page id', () => {
  assert.equal(parsePageRef('98305'), '98305');
  assert.equal(parsePageRef('https://x.atlassian.net/wiki/spaces/ENG/pages/98305/Atlas+launch+plan'), '98305');
  assert.equal(parsePageRef('https://x.atlassian.net/wiki/pages/viewpage.action?pageId=98305'), '98305');
  assert.equal(parsePageRef('https://x.atlassian.net/wiki/spaces/ENG/pages/edit-v2/98305'), '98305');
  assert.equal(parsePageRef('Atlas launch plan'), null);
  assert.equal(parsePageRef('https://example.com/pages/abc'), null);
});

test('values and changes read in plain language', () => {
  assert.equal(valueText('DEADLINE', '2027-02-01'), 'Mon, Feb 1, 2027');
  assert.equal(valueText('DURATION', 1), '1 day');
  assert.equal(valueText('PRECEDENCE', 10), '10 days after');
  assert.equal(valueText('PRECEDENCE', 0), 'right after');
  assert.equal(valueText('PRECEDENCE', -2), '2 days of overlap');
  assert.equal(valueText('MAX_GAP', 3), 'at most 3 days');
  assert.equal(amount(-2), '2-day overlap');
  assert.equal(amount(7), '7 days');
  assert.equal(shortDay(Date.UTC(2026, 11, 15, 10)), 'Dec 15, 2026');
  assert.equal(shortDay('nonsense'), null);
  assert.ok(sameRelax({ a: 3, b: 0 }, { a: 3 }));
  assert.ok(!sameRelax({ a: 3 }, { a: 2 }));
  assert.equal(relaxOf({ type: 'COMBINED', feasible: false, changes: [] }), null);
});

test('simulation controls are named by what they do and to which work, not by the full rule', () => {
  const ev = (task, title) => [{ id: `e:${task}:f`, task, kind: 'finish', label: title }, { id: `e:${task}:s`, task, kind: 'start', label: `${title} starts` }];
  const events = [...ev('1', 'PLAT-1 Atlas 2.0: complete the release candidate'), ...ev('2', 'PLAT-2 Atlas 2.0: legal review'), ...ev('3', 'PLAT-3 Atlas 2.0: launch')];
  const wait = leverLabel({ kind: 'PRECEDENCE', value: 10, subject: { from: 'e:1:f', to: 'e:2:f' } }, events);
  assert.equal(wait.title, 'Shorten the wait');
  assert.deepEqual(wait.about, [{ key: 'PLAT-1', name: 'Complete the release candidate' }, { key: 'PLAT-2', name: 'Legal review' }]);
  assert.equal(leverLabel({ kind: 'PRECEDENCE', value: 0, subject: { from: 'e:2:f', to: 'e:3:s' } }, events).title, 'Allow overlap');
  const promise = leverLabel({ kind: 'DEADLINE', value: '2027-02-01', promise: true, subject: { event: 'e:3:f' } }, events);
  assert.equal(promise.title, 'Move the promised date later');
  assert.equal(promise.about[0].name, 'Launch');
  assert.equal(leverLabel({ kind: 'DURATION', value: 5, subject: { task: '2' } }, events).about[0].name, 'Legal review');
  // Names that share no prefix stay whole, and an unknown item never shows a wrong name.
  assert.equal(leverLabel({ kind: 'DURATION', value: 5, subject: { task: '1' } }, [...ev('1', 'A-1 Web: build'), ...ev('2', 'Legal approval')]).about[0].name, 'Web: build');
  assert.deepEqual(leverLabel({ kind: 'DEADLINE', value: '2027-02-01', subject: { event: 'e:9:f' } }, events).about, []);
});

test('every proposal state and receipt check has words, and write-back is not a validity check', () => {
  for (const s of ['PENDING_APPROVAL', 'READY', 'ACCEPTED', 'DECLINED', 'CONFLICTED', 'CONFLICTED_RESTRICTED', 'EXPIRED', 'WITHDRAWN', 'SUPERSEDED']) {
    assert.ok(PROPOSAL_STATE[s]?.text, s);
  }
  assert.deepEqual(RECEIPT_CHECKS.map((c) => c.key), ['integrity', 'math', 'authorization', 'freshness', 'lifecycle']);
  assert.ok(!RECEIPT_CHECKS.some((c) => /write/i.test(c.key)));
  assert.equal(RECEIPT_CHECKS.find((c) => c.key === 'freshness').pass('UNKNOWN'), false, 'unknown freshness never shows as passing');
});
