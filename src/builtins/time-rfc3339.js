// L090-time-rfc3339: time.parse_rfc3339_ns in UTC — Go's time.Parse over layout
// "2006-01-02T15:04:05Z07:00" (strict RFC3339: uppercase T/Z only, fraction truncated to 9 digits),
// result in nanoseconds since the epoch, int64 range only ("time outside of valid range" under
// strict; undefined otherwise). Exports civilOf(ns): the UTC civil time of `ns` — pure civil
// calendar math, no Date, no Intl (both DESIGN-banned).

import { defineBuiltin } from '../core/registry.js';
import { regoError } from '../core/errors.js';
import { CODES } from '../core/errors.js';
import { num } from '../core/number.js';
import { RegoNumber } from '../core/number.js';

const LEAF = 'L090-time-rfc3339';
const NAME = 'time.parse_rfc3339_ns';

const RFC3339 = /^(\d{4})-(\d{2})-(\d{2})[T](\d{2}):(\d{2}):(\d{2})(\.\d+)?([Z]|[+-]\d{2}:\d{2})$/;

// Howard Hinnant's civil algorithms (public domain, integer-only).
export function daysFromCivil(y, m, d) {
  if (m <= 2) y -= 1;
  const era = Math.floor((y >= 0 ? y : y - 399) / 400);
  const yoe = y - era * 400;
  const mp = (m + 9) % 12;
  const doy = Math.floor((153 * mp + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

export function civilFromDays(z) {
  z += 719468;
  const era = Math.floor((z >= 0 ? z : z - 146096) / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const y = yoe + era * 400;
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const m = mp < 10 ? mp + 3 : mp - 9;
  return { year: y + (m <= 2 ? 1 : 0), month: m, day: d };
}

const isLeap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const daysInMonth = (y, m) => [31, isLeap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];

/** The UTC civil time of `ns` (a bigint): {year, month, day, hour, minute, second, nanos, weekday, yday}. */
export function civilOf(ns) {
  const days = ns / 86400000000000n < 0n && ns % 86400000000000n !== 0n ? ns / 86400000000000n - 1n : ns / 86400000000000n;
  const secsOfDay = Number(ns - days * 86400000000000n) / 1e9;
  const c = civilFromDays(Number(days));
  const hour = Math.floor(secsOfDay / 3600);
  const minute = Math.floor((secsOfDay % 3600) / 60);
  const second = secsOfDay % 60;
  const nanos = Number(ns - (days * 86400000000000n + BigInt(Math.floor(secsOfDay)) * 1000000000n));
  const jan1 = daysFromCivil(c.year, 1, 1);
  const yday = Number(days) - jan1 + 1;
  const weekday = ((Number(days) % 7) + 11) % 7; // 1970-01-01 = Thursday(4); 0=Sunday
  return { ...c, hour, minute, second, nanos, weekday, yday };
}

function int64(v) {
  return v >= -9223372036854775808n && v <= 9223372036854775807n;
}

/** Go-style operand check for the ns argument: a number (or [number, ""] array, OPA's probed
 * alternate form) with integer value in int64; else undefined — under strict,
 * `<name>: timestamp too big` (the wording OPA uses for fractional AND out-of-range ns). */
export function nsOf(name, vals, i, bctx) {
  let v = vals[i];
  if (Array.isArray(v)) {
    if (v.length !== 2 || v[1] !== '' || !(v[0] instanceof RegoNumber)) throw invalidArgs(name);
    v = v[0];
  }
  if (!(v instanceof RegoNumber)) throw invalidArgs(name);
  const fail = () => {
    if (bctx?.ctx?.strict === true) throw regoError(CODES.evalBuiltin, `${name}: timestamp too big`);
    return undefined;
  };
  const t = v.text;
  if (/[eE]/.test(t)) return fail();
  const [ip, fp = ''] = t.split('.');
  if (/[1-9]/.test(fp)) return fail();
  const bi = BigInt(ip || '0');
  if (!int64(bi)) return fail();
  return bi;
}

function invalidArgs(name) {
  return regoError(CODES.type, `${name}: invalid argument(s)`);
}

const RANGE = (name) => regoError(CODES.evalBuiltin, `${name}: time outside of valid range`);

defineBuiltin(NAME, {
  fn: (vals, bctx) => {
    const s = vals[0];
    if (typeof s !== 'string') throw invalidArgs(NAME);
    const strict = bctx?.ctx?.strict === true;
    const m = RFC3339.exec(s);
    if (!m) {
      if (!strict) return undefined;
      // Go's parse error wording, best effort per element
      throw regoError(CODES.evalBuiltin, `${NAME}: parsing time "${s}" as "2006-01-02T15:04:05Z07:00": cannot parse "${s}" as "2006"`);
    }
    const [, ys, ms, ds, hs, mins, secs, frac, zone] = m;
    const year = parseInt(ys, 10), month = parseInt(ms, 10), day = parseInt(ds, 10);
    const hour = parseInt(hs, 10), minute = parseInt(mins, 10), second = parseInt(secs, 10);
    if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month) || hour > 23 || minute > 59 || second > 59) {
      if (!strict) return undefined;
      throw regoError(CODES.evalBuiltin, `${NAME}: parsing time "${s}": ${month < 1 || month > 12 ? 'month out of range' : day < 1 || day > daysInMonth(year, month) ? 'day out of range' : 'element out of range'}`);
    }
    let off = 0n;
    if (zone !== 'Z') {
      const sign = zone[0] === '-' ? -1n : 1n;
      off = sign * (BigInt(parseInt(zone.slice(1, 3), 10)) * 3600n + BigInt(parseInt(zone.slice(4, 6), 10)) * 60n);
    }
    let fracNs = 0n;
    if (frac) {
      const digits = frac.slice(1).slice(0, 9).padEnd(9, '0');
      fracNs = BigInt(digits);
    }
    const total = BigInt(daysFromCivil(year, month, day)) * 86400000000000n
      + BigInt(hour * 3600 + minute * 60 + second) * 1000000000n + fracNs - off * 1000000000n;
    if (!int64(total)) {
      if (!strict) return undefined;
      throw RANGE(NAME);
    }
    return num(total);
  },
});
