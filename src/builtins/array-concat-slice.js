// L047-array-concat-slice: `array.concat` and `array.slice` (DESIGN.md "Leaves"). concat joins two
// arrays; slice answers the elements from `start` up to (not including) `stop`, a `stop` past the
// end taken as the end, a negative one clamped like OPA's Go slice, and `start` past `stop` empty.

import { notImplemented } from '../core/errors.js';
import { defineBuiltin } from '../core/registry.js';
import { operandError, operandOf } from '../core/operands.js';
import { arrayOf, isArray } from '../core/value.js';
import { toBigInt, toFloat } from '../core/number.js';

const LEAF = 'L047-array-concat-slice';

const index = (name, pos, v) => {
  operandOf(name, pos, v, 'number');
  const n = toBigInt(v);
  if (n === null) throw operandError(name, pos, 'must be an integer');
  return Number(n);
};

defineBuiltin('array.concat', {
  fn: (vals) => {
    const a = operandOf('array.concat', 1, vals[0], 'array');
    const b = operandOf('array.concat', 2, vals[1], 'array');
    return arrayOf([...a, ...b]);
  },
});

defineBuiltin('array.slice', {
  fn: (vals) => {
    const arr = operandOf('array.slice', 1, vals[0], 'array');
    const start = index('array.slice', 2, vals[1]);
    const stop = index('array.slice', 3, vals[2]);
    const clamp = (n) => Math.max(0, Math.min(arr.length, n));
    const s = clamp(start);
    const e = clamp(stop);
    if (s > e) return arrayOf([]);
    return arrayOf(arr.slice(s, e));
  },
});
