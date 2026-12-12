// L044-sum-product: sum, product — exact over arbitrary-precision numbers (add/multiply come
// from L038's arith.js). The operand is an array, set or object (its values); an empty
// collection sums to 0 and multiplies to 1.
import { defineBuiltin } from '../core/registry.js';
import { operandOf, operandTypeError } from '../core/operands.js';
import { num } from '../core/number.js';
import { isArray, isObject, isSet } from '../core/value.js';
import { add, multiply } from './arith.js';

function valuesOf(name, v) {
  if (isArray(v)) return v;
  if (isSet(v)) return [...v.values()];
  if (isObject(v)) return [...v.values()];
  throw operandTypeError(name, 1, v, 'array', 'set', 'object');
}

defineBuiltin('sum', {
  fn: (vals) => {
    const xs = valuesOf('sum', operandOf('sum', 1, vals[0], 'array', 'set', 'object'));
    let acc = num('0');
    for (const x of xs) acc = add(acc, x);
    return acc;
  },
});

defineBuiltin('product', {
  fn: (vals) => {
    const xs = valuesOf('product', operandOf('product', 1, vals[0], 'array', 'set', 'object'));
    let acc = num('1');
    for (const x of xs) acc = multiply(acc, x);
    return acc;
  },
});
