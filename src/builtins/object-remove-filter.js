// L051-object-remove-filter: object.remove, object.filter (DESIGN.md "Leaves"). The paths argument is a set, an
// array or an object; the keys OPA asks are its elements (a set's elements, an array's items, an object's keys —
// OPA v1.23.0 matches them at the object's top level, whatever a nested value says). filter keeps the entries
// under those keys, remove drops them; a key of the object the paths miss is untouched.

import { defineBuiltin } from '../core/registry.js';
import { operandOf } from '../core/operands.js';
import { objectOf, isObject, isArray, isSet, equal } from '../core/value.js';

/** Whether the paths collection names `key`. */
function names(paths, key) {
  if (isSet(paths)) return paths.has(key);
  if (isArray(paths)) return paths.some((v) => equal(v, key));
  return paths.has(key);
}

function walk(object, paths, keep) {
  const out = [];
  for (const [k, v] of object.entries()) {
    if (names(paths, k) === keep) out.push([k, v]);
  }
  return objectOf(out);
}

function both(name, vals) {
  const object = operandOf(name, 1, vals[0], 'object');
  const paths = operandOf(name, 2, vals[1], 'object', 'set', 'array');
  return [object, paths];
}

defineBuiltin('object.filter', {
  fn: (vals) => {
    const [object, paths] = both('object.filter', vals);
    return walk(object, paths, true);
  },
});

defineBuiltin('object.remove', {
  fn: (vals) => {
    const [object, paths] = both('object.remove', vals);
    return walk(object, paths, false);
  },
});
