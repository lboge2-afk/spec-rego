// L057-trim: trim, trim_left, trim_right, trim_prefix, trim_suffix, trim_space (Go's unicode.IsSpace). Its row is in
// DESIGN.md "Leaves". trim/trim_left/trim_right cut any of the runes of `cutset` off the ends; trim_prefix/trim_suffix
// strip the whole affix if present; trim_space strips unicode whitespace.

import { defineBuiltin } from '../core/registry.js';
import { operandOf } from '../core/operands.js';
import { arrayOf } from '../core/value.js';

const STR = 'string';

function runes(s) {
  return Array.from(s);
}

// Go strings.Trim with a cutset string: strip any rune contained in cutset.
function cutsetTrim(s, cutset, fromLeft, fromRight) {
  const set = new Set(runes(cutset));
  let cs = runes(s);
  let lo = 0;
  let hi = cs.length;
  if (fromLeft) while (lo < hi && set.has(cs[lo])) lo++;
  if (fromRight) while (hi > lo && set.has(cs[hi - 1])) hi--;
  return cs.slice(lo, hi).join('');
}

defineBuiltin('trim', {
  fn: (vals) => {
    const s = operandOf('trim', 1, vals[0], STR);
    const cutset = operandOf('trim', 2, vals[1], STR);
    return cutsetTrim(s, cutset, true, true);
  },
});

defineBuiltin('trim_left', {
  fn: (vals) => {
    const s = operandOf('trim_left', 1, vals[0], STR);
    const cutset = operandOf('trim_left', 2, vals[1], STR);
    return cutsetTrim(s, cutset, true, false);
  },
});

defineBuiltin('trim_right', {
  fn: (vals) => {
    const s = operandOf('trim_right', 1, vals[0], STR);
    const cutset = operandOf('trim_right', 2, vals[1], STR);
    return cutsetTrim(s, cutset, false, true);
  },
});

defineBuiltin('trim_prefix', {
  fn: (vals) => {
    const s = operandOf('trim_prefix', 1, vals[0], STR);
    const prefix = operandOf('trim_prefix', 2, vals[1], STR);
    return s.startsWith(prefix) ? s.slice(prefix.length) : s;
  },
});

defineBuiltin('trim_suffix', {
  fn: (vals) => {
    const s = operandOf('trim_suffix', 1, vals[0], STR);
    const suffix = operandOf('trim_suffix', 2, vals[1], STR);
    return s.endsWith(suffix) ? s.slice(0, s.length - suffix.length) : s;
  },
});

// Go unicode.IsSpace: '\t', '\n', '\v', '\f', '\r', ' ', U+0085, U+00A0, plus unicode White_Space (Zs et al).
const SPACE = /^[\t\n\v\f\r \u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+$/;

defineBuiltin('trim_space', {
  fn: (vals) => {
    const s = operandOf('trim_space', 1, vals[0], STR);
    const cs = runes(s);
    let lo = 0;
    let hi = cs.length;
    while (lo < hi && SPACE.test(cs[lo])) lo++;
    while (hi > lo && SPACE.test(cs[hi - 1])) hi--;
    return cs.slice(lo, hi).join('');
  },
});

export { arrayOf };
