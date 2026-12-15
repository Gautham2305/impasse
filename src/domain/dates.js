// @ts-check
/**
 * Day-index arithmetic for Impasse.
 *
 * Every date inside Impasse is an integer "day index": the number of days since
 * 1970-01-01 in the proleptic Gregorian calendar. There are no times of day and
 * no time zones, so there is no daylight-saving or locale ambiguity anywhere in
 * the maths. We never use `Date` arithmetic on local time.
 *
 * The conversion uses Howard Hinnant's integer civil-date algorithms
 * (days_from_civil / civil_from_days), which are exact for all years we accept.
 */

/** Lowest accepted date (inclusive). */
export const MIN_DATE = '2000-01-01';
/** Highest accepted date (inclusive). */
export const MAX_DATE = '2100-12-31';

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Integer days since 1970-01-01 for a valid civil date.
 * @param {number} y @param {number} m 1..12 @param {number} d 1..31
 */
export function daysFromCivil(y, m, d) {
  const yy = m <= 2 ? y - 1 : y;
  const era = Math.floor(yy / 400);
  const yoe = yy - era * 400;
  const mp = (m + 9) % 12; // March = 0
  const doy = Math.floor((153 * mp + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

/**
 * Civil date for a day index.
 * @param {number} z day index
 * @returns {{y:number,m:number,d:number}}
 */
export function civilFromDays(z) {
  const zz = z + 719468;
  const era = Math.floor(zz / 146097);
  const doe = zz - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const m = mp < 10 ? mp + 3 : mp - 9;
  const y = yoe + era * 400 + (m <= 2 ? 1 : 0);
  return { y, m, d };
}

/** Error thrown for any date that fails strict validation. */
export class InvalidDateError extends Error {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = 'InvalidDateError';
    this.code = 'INVALID_DATE';
  }
}

/**
 * Strictly parse `YYYY-MM-DD` into a day index.
 * Rejects anything that is not exactly that shape, any non-existent calendar
 * day (e.g. 2027-02-29) and anything outside [MIN_DATE, MAX_DATE].
 * @param {unknown} value
 * @returns {number}
 */
export function parseDate(value) {
  if (typeof value !== 'string') throw new InvalidDateError('Date must be a string in YYYY-MM-DD form');
  const match = DATE_RE.exec(value);
  if (!match) throw new InvalidDateError(`"${value.slice(0, 40)}" is not in YYYY-MM-DD form`);
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (m < 1 || m > 12 || d < 1 || d > 31) throw new InvalidDateError(`"${value}" is not a real calendar date`);
  const index = daysFromCivil(y, m, d);
  const back = civilFromDays(index);
  if (back.y !== y || back.m !== m || back.d !== d) throw new InvalidDateError(`"${value}" is not a real calendar date`);
  if (index < D_MIN || index > D_MAX) throw new InvalidDateError(`"${value}" is outside ${MIN_DATE}..${MAX_DATE}`);
  return index;
}

/**
 * Format a day index as `YYYY-MM-DD`.
 * @param {number} index
 */
export function formatDate(index) {
  if (!Number.isSafeInteger(index)) throw new InvalidDateError('Day index must be an integer');
  const { y, m, d } = civilFromDays(index);
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * Weekday for a day index (1970-01-01 was a Thursday).
 * @param {number} index
 */
export function weekday(index) {
  return WEEKDAYS[(((index + 3) % 7) + 7) % 7];
}

/**
 * Human label used everywhere in the UI, e.g. "Mon, Feb 1, 2027".
 * Dates always carry their weekday (design rule).
 * @param {number} index
 * @param {{year?: boolean}} [opts]
 */
export function labelDate(index, opts = {}) {
  const { y, m, d } = civilFromDays(index);
  const base = `${weekday(index)}, ${MONTHS[m - 1]} ${d}`;
  return opts.year === false ? base : `${base}, ${y}`;
}

/** Day index of MIN_DATE. */
export const D_MIN = daysFromCivil(2000, 1, 1);
/** Day index of MAX_DATE. */
export const D_MAX = daysFromCivil(2100, 12, 31);

/**
 * Validate an integer quantity of days within an inclusive range.
 * Rejects floats, NaN, Infinity, strings and anything outside the range.
 * @param {unknown} value
 * @param {number} min
 * @param {number} max
 * @param {string} what  name used in the error message
 * @returns {number}
 */
export function parseDays(value, min, max, what) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
    const err = new Error(`${what} must be a whole number of days`);
    // @ts-ignore attach a stable code for callers
    err.code = 'INVALID_NUMBER';
    throw err;
  }
  if (value < min || value > max) {
    const err = new Error(`${what} must be between ${min} and ${max} days`);
    // @ts-ignore
    err.code = 'INVALID_NUMBER';
    throw err;
  }
  return value;
}

/** Accepted ranges (blueprint §4.1). */
export const LIMITS = Object.freeze({
  duration: [0, 3650],
  lag: [-365, 3650],
  flex: [0, 365],
  gap: [0, 3650],
  cost: [1, 100],
});
