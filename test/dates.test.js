import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDate, formatDate, daysFromCivil, civilFromDays, labelDate, weekday, D_MIN, D_MAX, parseDays } from '../src/domain/dates.js';

test('round-trips every day from 2000-01-01 to 2100-12-31', () => {
  for (let d = D_MIN; d <= D_MAX; d++) {
    assert.equal(parseDate(formatDate(d)), d);
  }
});

test('known anchors', () => {
  assert.equal(daysFromCivil(1970, 1, 1), 0);
  assert.equal(parseDate('2027-02-01') - parseDate('2027-01-20'), 12);
  assert.equal(weekday(parseDate('2027-02-01')), 'Mon');
  assert.equal(weekday(parseDate('2027-02-06')), 'Sat');
  assert.equal(labelDate(parseDate('2027-01-20')), 'Wed, Jan 20, 2027');
  assert.deepEqual(civilFromDays(parseDate('2024-02-29')), { y: 2024, m: 2, d: 29 });
});

test('leap years', () => {
  assert.doesNotThrow(() => parseDate('2000-02-29')); // divisible by 400
  assert.doesNotThrow(() => parseDate('2024-02-29'));
  assert.throws(() => parseDate('2100-02-29'), /real calendar date/); // divisible by 100, not 400
  assert.throws(() => parseDate('2027-02-29'), /real calendar date/);
});

test('strict format rejections', () => {
  for (const bad of ['2027-2-1', ' 2027-02-01', '2027-02-01 ', '2027/02/01', '20270201', '2027-02-01T00:00:00Z', '1e3', '', '2027-13-01', '2027-00-10', '2027-04-31', '2027-01-00']) {
    assert.throws(() => parseDate(bad), (err) => err.code === 'INVALID_DATE', `should reject ${JSON.stringify(bad)}`);
  }
  for (const bad of [null, undefined, 20270201, {}, ['2027-02-01']]) {
    assert.throws(() => parseDate(bad), (err) => err.code === 'INVALID_DATE');
  }
});

test('domain range', () => {
  assert.throws(() => parseDate('1999-12-31'), /outside/);
  assert.throws(() => parseDate('2101-01-01'), /outside/);
  assert.equal(parseDate('2000-01-01'), D_MIN);
  assert.equal(parseDate('2100-12-31'), D_MAX);
});

test('integer day validation', () => {
  assert.equal(parseDays(10, 0, 3650, 'x'), 10);
  for (const bad of [1.5, NaN, Infinity, -Infinity, '10', null, 2 ** 60, 3651, -1]) {
    assert.throws(() => parseDays(bad, 0, 3650, 'x'), (err) => err.code === 'INVALID_NUMBER');
  }
});
