// L046-sort: `sort` over arrays and sets (DESIGN.md "Leaves"). The answer is an array of the
// elements in compare() order; a set's elements go in the same order the set prints in.

import { notImplemented } from '../core/errors.js';
import { defineBuiltin } from '../core/registry.js';
import { operandOf } from '../core/operands.js';
import { arrayOf, compare, isArray, isSet } from '../core/value.js';

const LEAF = 'L046-sort';

defineBuiltin('sort', {
  fn: (vals) => {
    const collection = operandOf('sort', 1, vals[0], 'array', 'set');
    const items = isArray(collection) ? [...collection] : Array.from(collection);
    return items.sort(compare);
  },
});
