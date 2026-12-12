// L059-search: contains, indexof, indexof_n, strings.count (code point indices). Its row is in DESIGN.md "Leaves".
// indexof returns the first code-point index of the substring or -1; indexof_n all of them; strings.count counts
// non-overlapping occurrences (Go strings.Count).

import { defineBuiltin } from '../core/registry.js';
import { operandOf, builtinError } from '../core/operands.js';
import { num } from '../core/number.js';
import { arrayOf } from '../core/value.js';

const STR = 'string';

function runes(s) {
  return Array.from(s);
}

function indexOfRune(hay, needle, from = 0) {
  if (needle.length === 0) return from; // empty needle matches at `from`
  const n = hay.length;
  outer: for (let i = from; i <= n - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer;
    return i;
  }
  return -1;
}

defineBuiltin('contains', {
  fn: (vals) => {
    const s = operandOf('contains', 1, vals[0], STR);
    const search = operandOf('contains', 2, vals[1], STR);
    return s.includes(search);
  },
});

defineBuiltin('indexof', {
  fn: (vals) => {
    const s = operandOf('indexof', 1, vals[0], STR);
    const search = operandOf('indexof', 2, vals[1], STR);
    const needle = runes(search);
    if (needle.length === 0) throw builtinError('indexof', 'empty search character');
    return num(indexOfRune(runes(s), needle));
  },
});

defineBuiltin('indexof_n', {
  fn: (vals) => {
    const s = operandOf('indexof_n', 1, vals[0], STR);
    const search = operandOf('indexof_n', 2, vals[1], STR);
    const hay = runes(s);
    const needle = runes(search);
    if (needle.length === 0) throw builtinError('indexof_n', 'empty search character');
    const out = [];
    let at = indexOfRune(hay, needle, needle.length === 0 ? 0 : 0);
    while (at !== -1) {
      out.push(num(at));
      at = indexOfRune(hay, needle, at + Math.max(needle.length, 1));
    }
    return arrayOf(out);
  },
});

defineBuiltin('strings.count', {
  fn: (vals) => {
    const s = operandOf('strings.count', 1, vals[0], STR);
    const substr = operandOf('strings.count', 2, vals[1], STR);
    if (substr.length === 0) return num(runes(s).length + 1); // Go strings.Count of "" is rune count + 1
    let n = 0;
    let at = s.indexOf(substr);
    while (at !== -1) {
      n++;
      at = s.indexOf(substr, at + substr.length);
    }
    return num(n);
  },
});
