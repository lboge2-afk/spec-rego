// L049-sets: `&`, `|`, intersection, union (DESIGN.md "Leaves"). `&` (and) is the elements common to both
// sets; `|` (or) their combination; intersection/union take one set-of-sets argument (OPA v1.23.0): of an
// empty set-of-sets both answers are the empty set; a member that is not a set is an invalid argument.

import { defineBuiltin } from '../core/registry.js';
import { operandOf, operandError } from '../core/operands.js';
import { setOf, isSet, EMPTY_SET } from '../core/value.js';

function bothSets(name, vals) {
  const a = operandOf(name, 1, vals[0], 'set');
  const b = operandOf(name, 2, vals[1], 'set');
  return [a, b];
}

defineBuiltin('and', {
  fn: (vals) => {
    const [a, b] = bothSets('and', vals);
    return setOf(a.values().filter((v) => b.has(v)));
  },
});

defineBuiltin('or', {
  fn: (vals) => {
    const [a, b] = bothSets('or', vals);
    return setOf([...a.values(), ...b.values()]);
  },
});

/** The members of a set-of-sets operand, or the invalid-argument throw. */
function members(name, vals) {
  const coll = operandOf(name, 1, vals[0], 'set');
  if (coll.size === 0) return EMPTY_SET; // intersection/union of no sets: the empty set
  for (const v of coll.values()) {
    if (!isSet(v)) throw operandError(name, 'invalid argument(s)');
  }
  return coll;
}

defineBuiltin('intersection', {
  fn: (vals) => {
    const coll = members('intersection', vals);
    let acc = null;
    for (const s of coll.values()) {
      acc = acc === null ? [...s.values()] : acc.filter((v) => s.has(v));
      if (acc.length === 0) return EMPTY_SET;
    }
    return setOf(acc ?? []);
  },
});

defineBuiltin('union', {
  fn: (vals) => {
    const coll = members('union', vals);
    const all = [];
    for (const s of coll.values()) all.push(...s.values());
    return setOf(all);
  },
});
