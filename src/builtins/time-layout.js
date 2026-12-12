// L091-time-layout: time.parse_ns(layout, value) — Go's reference-layout parser, in UTC, plus the
// named layouts (Layout, ANSIC, UnixDate, RubyDate, RFC822/Z, RFC850, RFC1123/Z, RFC3339,
// RFC3339Nano, Kitchen, Stamp*Milli/Micro/Nano, DateTime, DateOnly, TimeOnly — probed: all resolve
// and error wordings show the EXPANDED layout); and time.format(x) = RFC3339Nano of the UTC civil
// time (trailing zeros of the fraction trimmed, no dot when zero). Parse failure is undefined
// non-strict; under strict, Go's ParseError wording:
//   parsing time "<v>" as "<layout>": cannot parse "<rest of v>" as "<chunk or literal>"
//   parsing time "<v>": extra text: "<rest of v>"    (layout exhausted, value left)
//   parsing time "<v>": <month|day|hour|minute|second|time zone offset minute> out of range
// Results outside int64 nanoseconds (year 0 times, > 2262): undefined non-strict /
// `time outside of valid range` under strict. Zero-padded chunks need EXACT width ("01" rejects
// "6"); `2`/`3`/`4`/`5` take 1-2 digits; `_2`/`__2` skip one/two spaces. Zone abbreviations parse
// with offset 0 (unknown names too); tz hours are NOT range-checked but tz minutes >59 are
// (`time zone offset minute out of range`); +24:00 parses fine. Lowercase month/weekday/AM/PM
// accepted; lowercase t/z in the RFC3339 chunk forms are NOT. Pure civil math via L090 —
// no Date, no Intl, no crypto.

import { defineBuiltin } from '../core/registry.js';
import { regoError, CODES } from '../core/errors.js';
import { num } from '../core/number.js';
import { civilOf, daysFromCivil, nsOf } from './time-rfc3339.js';

const NAME = 'time.parse_ns';
const NS_SEC = 1000000000n;
const int64 = (v) => v >= -9223372036854775808n && v <= 9223372036854775807n;
const isLeap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const dim = (y, m) => [31, isLeap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];

const NAMED = {
  Layout: 'Mon Jan 2 15:04:05 -0700 MST 2006',
  ANSIC: 'Mon Jan _2 15:04:05 2006',
  UnixDate: 'Mon Jan _2 15:04:05 MST 2006',
  RubyDate: 'Mon Jan 02 15:04:05 -0700 2006',
  RFC822: '02 Jan 06 15:04 MST',
  RFC822Z: '02 Jan 06 15:04 -0700',
  RFC850: 'Monday, 02-Jan-06 15:04:05 MST',
  RFC1123: 'Mon, 02 Jan 2006 15:04:05 MST',
  RFC1123Z: 'Mon, 02 Jan 2006 15:04:05 -0700',
  RFC3339: '2006-01-02T15:04:05Z07:00',
  RFC3339Nano: '2006-01-02T15:04:05.999999999Z07:00',
  Kitchen: '3:04PM',
  Stamp: 'Jan _2 15:04:05',
  StampMilli: 'Jan _2 15:04:05.000',
  StampMicro: 'Jan _2 15:04:05.000000',
  StampNano: 'Jan _2 15:04:05.000000000',
  DateTime: '2006-01-02 15:04:05',
  DateOnly: '2006-01-02',
  TimeOnly: '15:04:05',
};

const LONG_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const LONG_WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function errParse(layout, value, chunk, rest) {
  return regoError(CODES.evalBuiltin, `${NAME}: parsing time "${value}" as "${layout}": cannot parse "${rest}" as "${chunk}"`);
}
function errRange(value, what) {
  return regoError(CODES.evalBuiltin, `${NAME}: parsing time "${value}": ${what} out of range`);
}
function errExtra(value, rest) {
  return regoError(CODES.evalBuiltin, `${NAME}: parsing time "${value}": extra text: "${rest}"`);
}

// width 2 / -1 (one-or-two) / exact n; r() builds the strict error
function getnum(v, w, r) {
  const d = v.slice(0, w === -1 ? (/[0-9]/.test(v[1] ?? '') ? 2 : 1) : w);
  if (d.length < 1 || d.length < w || !/^[0-9]+$/.test(d)) throw r();
  return [parseInt(d, 10), v.slice(d.length)];
}

function lookupWord(v, words, r) {
  for (const w of words) if (v.toLowerCase().startsWith(w.toLowerCase())) return [words.indexOf(w) + 1, v.slice(w.length)];
  throw r();
}

// Zone abbreviation: Go requires 3+ UPPERCASE ASCII letters (unknown names keep offset 0).
function getTZ(v, r) {
  let i = 0;
  while (i < v.length && v[i] >= 'A' && v[i] <= 'Z') i++;
  if (i < 3) throw r();
  return v.slice(i);
}

function tzChunkLen(rest) {
  for (const p of ['-07:00:00', '-070000', '-07:00', '-0700', '-07', 'Z07:00:00', 'Z070000', 'Z07:00', 'Z0700', 'Z07'])
    if (rest.startsWith(p)) return p.length;
  return 0;
}

// Numeric/ISO zone chunks. Minutes (or seconds) >59 -> "time zone offset minute out of range".
// Hours are not range-checked (probed: +24:00 parses). A bare "Z" on Z-forms means offset 0.
function parseOffset(chunk, v, r) {
  const strictMinute = (mm) => { if (mm > 59) throw regoError(CODES.evalBuiltin, `${NAME}: parsing time "${chunk.value}": time zone offset minute out of range`); };
  if (chunk.str[0] === 'Z' && v[0] === 'Z') return [0n, v.slice(1)];
  const sign = v[0] === '-' ? -1n : v[0] === '+' ? 1n : null;
  if (sign === null) throw r();
  let s = v.slice(1);
  const [hh, s1] = getnum(s, 2, r);
  s = s1;
  const colon = chunk.str.includes(':');
  let mm = 0, ss = 0;
  if (chunk.str.length > 3) {
    if (colon && s[0] !== ':') throw r();
    s = colon ? s.slice(1) : s;
    [mm, s] = getnum(s, 2, r);
    if (chunk.str.length > 6) {
      if (colon && s[0] !== ':') throw r();
      s = colon ? s.slice(1) : s;
      [ss, s] = getnum(s, 2, r);
    }
  }
  strictMinute(mm > 0 || ss > 0 ? Math.max(mm, ss) : mm);
  return [sign * (BigInt(hh) * 3600n + BigInt(mm) * 60n + BigInt(ss)), s];
}

function parseDateChunk(c, f, v, r) {
  let out = v;
  switch (c.std) {
    case 'longYear': {
      if (!/^\d{4}/.test(v)) throw r();
      f.year = parseInt(v.slice(0, 4), 10);
      return v.slice(4);
    }
    case 'year': {
      const [n, rest] = getnum(v, 2, r);
      f.year = n >= 69 ? 1900 + n : 2000 + n;
      return rest;
    }
    case 'month': { const [n, rest] = lookupWord(v, MONTHS, r); f.month = n; return rest; }
    case 'longMonth': { const [n, rest] = lookupWord(v, LONG_MONTHS, r); f.month = n; return rest; }
    case 'weekDay': { const [, rest] = lookupWord(v, WEEKDAYS, r); return rest; }
    case 'longWeekDay': { const [, rest] = lookupWord(v, LONG_WEEKDAYS, r); return rest; }
    case 'tz': return getTZ(v, r);
    case 'zeroMonth': case 'zeroDay': { const [n, rest] = getnum(v, 2, r); if (c.std === 'zeroMonth') f.month = n; else f.day = n; return rest; }
    case 'day': { const [n, rest] = getnum(v, -1, r); f.day = n; return rest; }
    case 'underDay': { const [n, rest] = getnum(v[0] === ' ' ? v.slice(1) : v, -1, r); f.day = n; return rest; }
    case 'zeroYearDay': { const [n, rest] = getnum(v, 3, r); f.day = n; return rest; }
    case 'underYearDay': { const [n, rest] = getnum(v.replace(/^ {1,2}/, ''), -1, r); f.day = n; return rest; }
    default: return v;
  }
}

// Go: a fractional second in the VALUE is consumed after the seconds even when the layout has
// no fraction chunk (unless the very next layout chunk is one — probed layout_nine_digits)
function eatValueFrac(v, f, r, lrest) {
  const nxt = nextChunk(lrest).std;
  if (nxt === 'frac') return v;
  if (/^[.,]/.test(v) && /[0-9]/.test(v[1] ?? '')) {
    let i = 1;
    while (i < v.length && /[0-9]/.test(v[i])) i++;
    const digits = v.slice(1, i);
    if (digits.length > 9) throw r();
    f.ns = BigInt(digits.padEnd(9, '0'));
    return v.slice(i);
  }
  return v;
}

function parseTimeChunk(c, f, v, r, lrest) {
  switch (c.std) {
    case 'hour': { const [n, rest] = getnum(v, 2, r); f.hour = n; return rest; }
    case 'hour12': case 'zeroHour12': { const [n, rest] = getnum(v, c.std === 'hour12' ? -1 : 2, r); f.hour12 = n; return rest; }
    case 'minute': { const [n, rest] = getnum(v, -1, r); f.minute = n; return rest; }
    case 'zeroMinute': { const [n, rest] = getnum(v, 2, r); f.minute = n; return rest; }
    case 'second': { const [n, rest] = getnum(v, -1, r); f.second = n; return eatValueFrac(rest, f, r, lrest); }
    case 'zeroSecond': { const [n, rest] = getnum(v, 2, r); f.second = n; return eatValueFrac(rest, f, r, lrest); }
    case 'pm': case 'pmLower': {
      const up = v.slice(0, 2).toUpperCase();
      if (up !== 'AM' && up !== 'PM') throw r();
      f.pm = up === 'PM';
      return v.slice(2);
    }
    case 'frac': {
      // '.' + c.n digits required (zero-form) or up to c.n (nine-form; wholly optional in Go)
      if (c.form === '9' && v[0] !== '.') return v;
      if (v[0] !== '.') throw r();
      let i = 1;
      while (i < v.length && /[0-9]/.test(v[i]) && i - 1 < c.n) i++;
      const digits = v.slice(1, i);
      if (c.form === '0' ? digits.length !== c.n : digits.length === 0) throw r();
      f.ns = BigInt(digits.padEnd(9, '0'));
      return v.slice(i);
    }
    case 'tzNum': return parseOffset(c, v, r);
    default: return v;
  }
}

function checkRange(value, f, strict) {
  const bad = (k) => { if (strict) throw errRange(value, k); return null; };
  if (f.pm !== null) {
    if (f.hour12 === null || f.hour12 < 0 || f.hour12 > 12) return bad('hour');
    f.hour = (f.hour12 % 12) + (f.pm ? 12 : 0);
  } else if (f.hour12 !== null) f.hour = f.hour12 === 12 ? 0 : f.hour12;
  if (f.month < 1 || f.month > 12) return bad('month');
  if (f.day < 1 || f.day > dim(f.year ?? 0, f.month)) return bad('day');
  if (f.hour < 0 || f.hour > 23) return bad('hour');
  if (f.minute > 59) return bad('minute');
  if (f.second > 59) return bad('second');
  return f;
}

// Go's nextStdChunk, table-driven: [literal prefix, chunk code, chunk string, rest, meta]
function nextChunk(l) {
  for (let i = 0; i < l.length; i++) {
    const rest = l.slice(i);
    if ((l[i] === '.' || l[i] === ',') && (rest[1] === '0' || rest[1] === '9')) {
      const m = rest.slice(1).match(/^0+|^9+/);
      const run = m[0];
      if (!/[0-9]/.test(rest.slice(1 + run.length)[0] ?? ''))
        return { pre: l.slice(0, i), std: 'frac', str: rest.slice(0, 1 + run.length), suf: rest.slice(1 + run.length), form: rest[1], n: run.length };
    }
    for (const [p, std] of CHUNKS) {
      if (rest.startsWith(p)) return { pre: l.slice(0, i), std, str: p, suf: rest.slice(p.length) };
    }
  }
  return { pre: l, std: null, str: '', suf: '' };
}

const CHUNKS = [
  ['Z07:00:00', 'tzNum'], ['Z070000', 'tzNum'], ['Z07:00', 'tzNum'], ['Z0700', 'tzNum'], ['Z07', 'tzNum'],
  ['-07:00:00', 'tzNum'], ['-070000', 'tzNum'], ['-07:00', 'tzNum'], ['-0700', 'tzNum'], ['-07', 'tzNum'],
  ['__2', 'underYearDay'], ['_2', 'underDay'], ['January', 'longMonth'], ['Jan', 'month'],
  ['Monday', 'longWeekDay'], ['Mon', 'weekDay'], ['MST', 'tz'], ['002', 'zeroYearDay'],
  ['2006', 'longYear'], ['01', 'zeroMonth'], ['02', 'zeroDay'], ['03', 'zeroHour12'], ['04', 'zeroMinute'],
  ['05', 'zeroSecond'], ['06', 'year'], ['15', 'hour'], ['PM', 'pm'], ['pm', 'pmLower'],
  ['2', 'day'], ['3', 'hour12'], ['4', 'minute'], ['5', 'second'],
];

function parseValue(layout, value, strict) {
  const f = { year: null, month: 1, day: 1, hour: 0, minute: 0, second: 0, ns: 0n, pm: null, hour12: null, off: 0n };
  let l = layout, v = value;
  for (;;) {
    const c = nextChunk(l);
    if (c.pre && !v.startsWith(c.pre)) {
      if (strict) throw errParse(layout, value, c.pre, v);
      return null;
    }
    v = v.slice(c.pre.length);
    if (!c.std) break;
    l = c.suf;
    const r = () => errParse(layout, value, c.str, v);
    if (c.std === 'tzNum') {
      const [off, rest] = parseOffset(c, v, r);
      f.off = off;
      v = rest;
    } else {
      v = 'month|longMonth|weekDay|longWeekDay|tz|zeroMonth|zeroDay|day|underDay|zeroYearDay|underYearDay|year|longYear'.includes(c.std) ? parseDateChunk(c, f, v, r)
        : parseTimeChunk(c, f, v, r, l);
      if (v === null) return null;
    }
  }
  if (v) {
    if (strict) throw errExtra(value, v);
    return null;
  }
  return checkRange(value, f, strict);
}

defineBuiltin('time.parse_ns', {
  fn: (vals, bctx) => {
    const [layout, value] = vals;
    if (typeof layout !== 'string' || typeof value !== 'string') throw regoError(CODES.type, `${NAME}: invalid argument(s)`);
    const strict = bctx?.ctx?.strict === true;
    const f = parseValue(NAMED[layout] ?? layout, value, strict);
    if (f === null) return undefined;
    const total = BigInt(daysFromCivil(f.year ?? 0, f.month, f.day)) * 86400000000000n
      + BigInt(f.hour * 3600 + f.minute * 60 + f.second) * NS_SEC + f.ns - f.off * NS_SEC;
    if (!int64(total)) {
      if (strict) throw regoError(CODES.evalBuiltin, `${NAME}: time outside of valid range`);
      return undefined;
    }
    return num(total);
  },
});

defineBuiltin('time.format', {
  fn: (vals, bctx) => {
    const ns = nsOf('time.format', vals, 0, bctx);
    if (ns === undefined) return undefined;
    const c = civilOf(ns);
    const p2 = (n) => String(n).padStart(2, '0');
    let out = `${String(c.year).padStart(4, '0')}-${p2(c.month)}-${p2(c.day)}T${p2(c.hour)}:${p2(c.minute)}:${p2(c.second)}`;
    const frac = String(c.nanos).padStart(9, '0').replace(/0+$/, '');
    if (frac) out += '.' + frac;
    return out + 'Z';
  },
});
