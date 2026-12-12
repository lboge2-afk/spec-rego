// L092-time-parts: time.date, time.clock, time.weekday — the UTC civil parts of a nanosecond
// timestamp (probed vs OPA v1.23.0): date = [year, month, day], clock = [hour, minute, second],
// weekday = "Sunday".."Saturday"; fractional ns operands are undefined. Pure civil math via
// L090's civilOf — no Date, no Intl.

import { defineBuiltin } from '../core/registry.js';
import { regoError, CODES } from '../core/errors.js';
import { arrayOf } from '../core/value.js';
import { num } from '../core/number.js';
import { civilOf, nsOf } from './time-rfc3339.js';

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function invalidArgs(name) {
  return regoError(CODES.type, `${name}: invalid argument(s)`);
}

defineBuiltin('time.date', {
  fn: (vals, bctx) => {
    const ns = nsOf('time.date', vals, 0, bctx);
    if (ns === undefined) return undefined;
    const c = civilOf(ns);
    return arrayOf([num(c.year), num(c.month), num(c.day)]);
  },
});

defineBuiltin('time.clock', {
  fn: (vals, bctx) => {
    const ns = nsOf('time.clock', vals, 0, bctx);
    if (ns === undefined) return undefined;
    const c = civilOf(ns);
    return arrayOf([num(c.hour), num(c.minute), num(c.second)]);
  },
});

defineBuiltin('time.weekday', {
  fn: (vals, bctx) => {
    const ns = nsOf('time.weekday', vals, 0, bctx);
    if (ns === undefined) return undefined;
    const c = civilOf(ns);
    return WEEKDAYS[c.weekday];
  },
});
