// L052-object-union: object.union, object.union_n (the recursive merge) (DESIGN.md "Leaves"). union(a, b) merges
// b into a; of two objects under one key the merge recurses, else b's value stands. union_n(objects) folds union
// over one array of objects; of an empty array, the empty object. A non-object operand is an invalid argument.

import { defineBuiltin } from '../core/registry.js';
import { operandOf, operandElementError } from '../core/operands.js';
import { objectOf, isObject, isArray } from '../core/value.js';

/** The recursive merge of `b` onto `a` (b's values win). */
function merge(a, b) {
  const out = [];
  const keys = new Set([...a.keys(), ...b.keys()]);
  for (const k of keys) {
    const av = a.has(k) ? a.get(k) : undefined;
    const bv = b.has(k) ? b.get(k) : undefined;
    if (a.has(k) && b.has(k) && isObject(av) && isObject(bv)) out.push([k, merge(av, bv)]);
    else if (b.has(k)) out.push([k, bv]);
    else out.push([k, av]);
  }
  return objectOf(out);
}

defineBuiltin('object.union', {
  fn: (vals) => {
    const a = operandOf('object.union', 1, vals[0], 'object');
    const b = operandOf('object.union', 2, vals[1], 'object');
    return merge(a, b);
  },
});

defineBuiltin('object.union_n', {
  fn: (vals) => {
    const list = operandOf('object.union_n', 1, vals[0], 'array');
    if (list.length === 0) return objectOf();
    let acc = null;
    for (const o of list) {
      if (!isObject(o)) throw operandElementError('object.union_n', 1, list, o, 'object');
      acc = acc === null ? o : merge(acc, o);
    }
    return acc;
  },
});
