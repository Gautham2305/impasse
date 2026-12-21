import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractReadings, parseCount, parseWrittenDate, quoteStatus } from '../src/domain/extract.js';

const one = (text, opts) => extractReadings(text, opts).candidates;

test('number words and digits', () => {
  assert.equal(parseCount('ten'), 10);
  assert.equal(parseCount('twenty-one'), 21);
  assert.equal(parseCount('twenty one'), 21);
  assert.equal(parseCount('14'), 14);
  assert.equal(parseCount('seventy'), null);
  assert.equal(parseCount('lots'), null);
});

test('written dates: unambiguous accepted, numeric slash dates flagged, impossible rejected', () => {
  assert.deepEqual(parseWrittenDate('2027-02-01'), { index: 20850 });
  assert.ok('index' in parseWrittenDate('Feb 1, 2027'));
  assert.ok('index' in parseWrittenDate('1 February 2027'));
  assert.ok('index' in parseWrittenDate('February 1st 2027'));
  assert.deepEqual(parseWrittenDate('02/03/2027'), { ambiguous: 'NUMERIC_DATE' });
  assert.equal(parseWrittenDate('Feb 30, 2027'), null);
  assert.equal(parseWrittenDate('Smarch 3, 2027'), null);
});

// A labeled corpus (blueprint §14.1: 60 sentences, here plus the negatives below):
// [text, expected kind, expected value, expected flags subset]
const CORPUS = [
  ['Reviews require a minimum of ten calendar days after engineering completion (PLAT-101).', 'PRECEDENCE', 10, []],
  ['Legal needs 10 days after PLAT-101 ships.', 'PRECEDENCE', 10, []],
  ['Security review takes at least 5 business days after code freeze for SEC-4.', 'PRECEDENCE', 5, ['UNSUPPORTED_UNIT']],
  ['Translation requires twenty-one days following DOCS-12.', 'PRECEDENCE', 21, []],
  ['Marketing assets must be ready no later than Feb 1, 2027 for MKT-3.', 'DEADLINE', '2027-02-01', []],
  ['Ship SALES-88 by 2027-02-01.', 'DEADLINE', '2027-02-01', []],
  ['Complete MKT-3 before 1 February 2027.', 'DEADLINE', '2027-01-31', []],
  ['PLAT-101 cannot start no earlier than January 8, 2027.', 'RELEASE', '2027-01-08', []],
  ['Work on PLAT-9 starts after 2027-01-08.', 'RELEASE', '2027-01-09', []],
  ['Deliver by 02/03/2027 for MKT-3.', 'DEADLINE', null, ['AMBIGUOUS_DATE']],
  ['Legal requires at least 10 days after engineering is done.', 'PRECEDENCE', 10, ['NEEDS_SUBJECT']],
  // Phrasings
  ['QA needs at least two days after PLAT-4 is merged.', 'PRECEDENCE', 2, []],
  ['Audit requires a minimum of 14 days following SEC-2.', 'PRECEDENCE', 14, []],
  ['Sign-off takes no less than three calendar days after PLAT-8.', 'PRECEDENCE', 3, []],
  ['Review needs not less than 30 days from delivery of PLAT-8.', 'PRECEDENCE', 30, []],
  ['Onboarding takes forty five days after HR-1 closes.', 'PRECEDENCE', 45, []],
  ['Soak testing requires 1 day after PLAT-2.', 'PRECEDENCE', 1, []],
  ['Vendor review takes 7 working days after PROC-3 is filed.', 'PRECEDENCE', 7, ['UNSUPPORTED_UNIT']],
  ['Printing needs a minimum of 120 days after MKT-9.', 'PRECEDENCE', 120, []],
  ['We require zero days after PLAT-2 to start the smoke test.', 'PRECEDENCE', 0, []],
  ['Legal approval requires a minimum of TEN calendar days after PLAT-101.', 'PRECEDENCE', 10, []],
  // Deadline words
  ['The contract must be signed on or before March 5, 2027 (SALES-1).', 'DEADLINE', '2027-03-05', []],
  ['OPS-4 is due no later than 5th March 2027.', 'DEADLINE', '2027-03-05', []],
  ['Freeze OPS-4 before 2027-03-01.', 'DEADLINE', '2027-02-28', []],
  ['Freeze OPS-4 before 2028-03-01.', 'DEADLINE', '2028-02-29', []],
  ['Finish OPS-4 by Sept 30, 2027.', 'DEADLINE', '2027-09-30', []],
  ['Finish OPS-4 by Sep. 30, 2027.', 'DEADLINE', '2027-09-30', []],
  ['Close the books by December 31st, 2027 for FIN-2.', 'DEADLINE', '2027-12-31', []],
  ['The launch is due by 2027-04-01.', 'DEADLINE', '2027-04-01', ['NEEDS_SUBJECT']],
  ['Submit EDU-3 by 31.12.2027.', 'DEADLINE', null, ['AMBIGUOUS_DATE']],
  ['Submit EDU-3 no later than 1/2/27.', 'DEADLINE', null, ['AMBIGUOUS_DATE']],
  // Release words
  ['WEB-6 work may begin no earlier than March 1, 2027.', 'RELEASE', '2027-03-01', []],
  ['WEB-6 must not before 2027-03-01 be deployed.', 'RELEASE', '2027-03-01', []],
  ['Deploy WEB-6 on or after 2027-03-01.', 'RELEASE', '2027-03-01', []],
  ['Deploy WEB-6 after 2027-12-31.', 'RELEASE', '2028-01-01', []],
  ['Hiring for HR-2 opens starting 4 January 2027.', 'RELEASE', '2027-01-04', []],
  // Typography as Confluence renders it
  ['Review requires a minimum of 10 calendar days after PLAT\u2011101 and\u00a0PLAT-102.', 'PRECEDENCE', 10, []],
  ['Legal\u2019s review needs 10 days after PLAT-101.', 'PRECEDENCE', 10, []],
];

test('labeled corpus: kind, value and flags', () => {
  for (const [text, kind, value, flags] of CORPUS) {
    const c = one(text);
    const hit = c.find((x) => x.kind === kind);
    assert.ok(hit, `no ${kind} in: ${text}`);
    assert.equal(hit.value, value, text);
    for (const f of flags) assert.ok(hit.flags.includes(f), `${text} missing flag ${f}`);
  }
});

test('non-commitment sentences produce nothing', () => {
  for (const text of [
    'We had a great launch last year.',
    'The team met for ten minutes after lunch.',
    'Reviews are thorough.',
    'Version 2.0 is better than 1.9.',
    'Call me by Friday.',
    'The office is open 5 days a week.',
    'We shipped 10 days ahead of plan.',
    'After the review, ten people joined.',
    'Sales grew by 2027 units.',
    'By the way, the demo went well.',
    'The policy was updated on 2027-01-05.',
    'Meet between March 1 and March 3.',
    'Submit by February 30, 2027.',
    'Deliver by 2199-01-01.',
    'Holidays are 25 days per year.',
    'The retention period is ninety days.',
    'He arrived after lunch on Tuesday.',
    'Numbers improved from 10 to 12.',
    'See section 4 before reading on.',
    'The next release is planned for spring.',
    'Start the meeting after everyone has joined.',
    'It takes days to load after a restart.',
    'Fixed in build 2027.02.01 yesterday.',
  ]) {
    assert.deepEqual(one(text), [], text);
  }
});

test('quote spans are exact and the quote is the full sentence', () => {
  const text = 'Intro sentence.   Reviews require a minimum of ten calendar days after engineering completion (PLAT-101). Outro.';
  const [c] = one(text);
  const normalized = 'Intro sentence. Reviews require a minimum of ten calendar days after engineering completion (PLAT-101). Outro.';
  assert.equal(normalized.slice(c.span.start, c.span.end), c.quote);
  assert.deepEqual(c.issueKeys, ['PLAT-101']);
  assert.ok(c.context.includes('Intro sentence.'));
});

test('bounded output', () => {
  const text = Array.from({ length: 100 }, (_, i) => `Item ${i} for ABC-${i} is due by 2027-03-01.`).join(' ');
  const { candidates } = extractReadings(text);
  assert.equal(candidates.length, 30);
});

test('quote status detects removal but tolerates whitespace changes', () => {
  const q = 'Reviews require a minimum of ten calendar days after engineering completion.';
  assert.equal(quoteStatus(`Policy.\n\n  Reviews   require a minimum of ten calendar days after engineering completion. End`, q), 'PRESENT');
  assert.equal(quoteStatus('Reviews require a minimum of seven calendar days after engineering completion.', q), 'MISSING');
});

test('periods inside dates and month abbreviations do not split a sentence', () => {
  const { candidates } = extractReadings('Ship OPS-4 by Sep. 30, 2027. Start OPS-5 after 2027-10-01. Version 2.0 is out.');
  assert.deepEqual(candidates.map((c) => [c.value, c.quote]), [['2027-09-30', 'Ship OPS-4 by Sep. 30, 2027.'], ['2027-10-02', 'Start OPS-5 after 2027-10-01.']]);
});

test('negated date words never become the opposite bound (generalization finding 2026-12-21)', () => {
  const read = (t) => one(t).map((c) => [c.kind, c.value]);
  assert.deepEqual(read('Work on OPS-1 can begin not before 2027-05-03.'), [['RELEASE', '2027-05-03']]);
  assert.deepEqual(read('OPS-1 cannot start before 2027-05-03.'), [['RELEASE', '2027-05-03']]);
  assert.deepEqual(read("OPS-1 can't begin until May 3, 2027."), [['RELEASE', '2027-05-03']]);
  assert.deepEqual(read('Deliver OPS-1 not later than 2027-05-03.'), [['DEADLINE', '2027-05-03']]);
  assert.deepEqual(read('OPS-1 must not ship after 2027-05-03.'), []);
  assert.deepEqual(read('OPS-1 must never be released before 2027-05-03.'), []);
  assert.deepEqual(read('Ship OPS-1 by 2027-05-03.'), [['DEADLINE', '2027-05-03']]);
  assert.deepEqual(read('Start OPS-1 after 2027-05-03.'), [['RELEASE', '2027-05-04']]);
});
