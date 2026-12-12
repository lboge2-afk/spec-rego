// L045-min-max: `max` and `min` over arrays and sets (DESIGN.md "Leaves"). The answer is the
// element compare() puts last (resp. first); of an empty collection the call is undefined.

import { notImplemented } from '../core/errors.js';
import { defineBuiltin } from '../core/registry.js';
import { operandOf } from '../core/operands.js';
import { compare, isArray, isSet } from '../core/value.js';

const LEAF = 'L045-min-max';

/** The last (most) or first (least) element of the collection under compare(), or undefined. */
function extremum(collection, dir) {
  let best;
  for (const v of isArray(collection) ? collection : collection.values()) {
    if (best === undefined || dir * compare(v, best) > 0) best = v;
  }
  return best;
}

const max = (vals) => extremum(operandOf('max', 1, vals[0], 'array', 'set'), 1);
const min = (vals) => extremum(operandOf('min', 1, vals[0], 'array', 'set'), -1);

defineBuiltin('max', { fn: max });
defineBuiltin('min', { fn: min });
