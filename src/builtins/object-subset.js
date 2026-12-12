// L053-object-subset: object.subset (DESIGN.md "Leaves"). subset(super, sub) asks whether sub fits inside
// super: two objects recurse key by key; a sub that is a set or an array fits when every one of its elements
// is in super; a scalar sub must be equal. A composite value under a key of two objects is the same question
// at that key (its elements in the super value). Of operands OPA refuses, the call is undefined.

import { defineBuiltin } from '../core/registry.js';
import { operandOf } from '../core/operands.js';
import { isObject, isArray, isSet, equal } from '../core/value.js';

/** Whether every element of `xs` is in `super` (objects: of their values). */
function elementsIn(xs, superV) {
  if (isSet(xs)) return [...xs.values()].every((v) => contains(superV, v));
  if (isArray(xs)) return xs.every((v) => contains(superV, v));
  if (isObject(xs)) return xs.entries().every(([, v]) => contains(superV, v));
  return false;
}

/** Whether `v` is an element of the set, array or object `xs` (objects: of their values). */
function contains(xs, v) {
  if (isSet(xs)) return xs.has(v);
  if (isArray(xs)) return xs.some((x) => equal(x, v));
  if (isObject(xs)) return xs.entries().some(([, x]) => equal(x, v));
  return false;
}

function subset(superV, sub) {
  if (isObject(superV) && isObject(sub)) {
    for (const [k, v] of sub.entries()) {
      if (!superV.has(k)) return false;
      const sv = superV.get(k);
      if (isObject(sv) && isObject(v)) {
        if (!subset(sv, v)) return false;
      } else if (isSet(v) || isArray(v) || isObject(v)) {
        if (!equal(sv, v) && !elementsIn(v, sv)) return false;
      } else if (!equal(sv, v)) return false;
    }
    return true;
  }
  if (isSet(sub) || isArray(sub) || isObject(sub)) return elementsIn(sub, superV);
  return undefined;
}

defineBuiltin('object.subset', {
  fn: (vals) => {
    const superV = operandOf('object.subset', 1, vals[0], 'object', 'set', 'array');
    const sub = operandOf('object.subset', 2, vals[1], 'object', 'set', 'array');
    return subset(superV, sub);
  },
});
