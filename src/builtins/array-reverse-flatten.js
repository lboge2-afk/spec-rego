// L048-array-reverse-flatten: `array.reverse` and `array.flatten` (DESIGN.md "Leaves"). reverse
// answers the elements last to first; flatten splices every direct array element into the answer,
// one level, in order.

import { notImplemented } from '../core/errors.js';
import { defineBuiltin } from '../core/registry.js';
import { operandOf } from '../core/operands.js';
import { arrayOf, isArray } from '../core/value.js';

const LEAF = 'L048-array-reverse-flatten';

defineBuiltin('array.reverse', {
  fn: (vals) => {
    const arr = operandOf('array.reverse', 1, vals[0], 'array');
    return arrayOf([...arr].reverse());
  },
});

defineBuiltin('array.flatten', {
  fn: (vals) => {
    const arr = operandOf('array.flatten', 1, vals[0], 'array');
    const out = [];
    for (const v of arr) {
      if (isArray(v)) out.push(...v);
      else out.push(v);
    }
    return arrayOf(out);
  },
});
