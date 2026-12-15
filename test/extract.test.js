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

// A labeled corpus: [text, expected kind, expected value, expected flags subset]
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
