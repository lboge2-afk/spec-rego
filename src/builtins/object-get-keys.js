// L050-object-get-keys: object.get (a key or a path), object.keys (DESIGN.md "Leaves"). object.get(object, key,
// default): `key` a value (looked up whole) or an array (a path walked segment by segment, over objects and array
// indexes); of a miss the default stands. object.keys(object) is the set of its keys.

import { defineBuiltin } from '../core/registry.js';
import { operandOf } from '../core/operands.js';
import { setOf, isNumber, isObject, isArray } from '../core/value.js';

/** The value under a key or a path array, or undefined. */
function get(object, key) {
  if (isArray(key)) {
    let cur = object;
    for (const seg of key) {
      if (isObject(cur) && cur.has(seg)) cur = cur.get(seg);
      else if (isArray(cur) && isNumber(seg) && cur[Number(seg.text)] !== undefined) cur = cur[Number(seg.text)];
      else return undefined;
    }
    return cur;
  }
  return object.has(key) ? object.get(key) : undefined;
}

defineBuiltin('object.get', {
  fn: (vals) => {
    const object = operandOf('object.get', 1, vals[0], 'object');
    operandOf('object.get', 2, vals[1], 'array', 'object', 'set', 'string', 'number', 'boolean', 'null');
    const got = get(object, vals[1]);
    return got === undefined ? vals[2] : got;
  },
});

defineBuiltin('object.keys', {
  fn: (vals) => {
    const object = operandOf('object.keys', 1, vals[0], 'object');
    return setOf(object.keys());
  },
});
