// L058-case-reverse: lower, upper (Go's per-rune case maps), strings.reverse. Its row is in DESIGN.md "Leaves".
// lower/upper map each rune (JS toLowerCase/toUpperCase); strings.reverse reverses the rune order.

import { defineBuiltin } from '../core/registry.js';
import { operandOf } from '../core/operands.js';

const STR = 'string';

defineBuiltin('lower', {
  fn: (vals) => {
    const s = operandOf('lower', 1, vals[0], STR);
    return s.toLowerCase();
  },
});

defineBuiltin('upper', {
  fn: (vals) => {
    const s = operandOf('upper', 1, vals[0], STR);
    return s.toUpperCase();
  },
});

defineBuiltin('strings.reverse', {
  fn: (vals) => {
    const s = operandOf('strings.reverse', 1, vals[0], STR);
    return Array.from(s).reverse().join('');
  },
});
