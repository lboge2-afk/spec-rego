// L060-replace-substring: replace, strings.replace_n, substring. Its row is in DESIGN.md "Leaves". replace swaps all
// occurrences; strings.replace_n applies a patterns object (old -> new) in one pass like Go's strings.Replacer
// (earliest pattern at each position wins); substring cuts `length` code points from `start` (negative start/length or
// start past the end are builtin errors, OPA v1.23.0 wording).

import { defineBuiltin } from '../core/registry.js';
import { operandOf, operandTypeError, operandError, builtinError } from '../core/operands.js';
import { arrayOf, isString } from '../core/value.js';
import { toBigInt } from '../core/number.js';

const STR = 'string';

function runes(s) {
  return Array.from(s);
}

defineBuiltin('replace', {
  fn: (vals) => {
    const s = operandOf('replace', 1, vals[0], STR);
    const old = operandOf('replace', 2, vals[1], STR);
    const rep = operandOf('replace', 3, vals[2], STR);
    if (old.length === 0) return s.length === 0 ? rep : rep + s.split('').join(rep) + rep;
    return s.split(old).join(rep);
  },
});

defineBuiltin('strings.replace_n', {
  fn: (vals) => {
    const patterns = operandOf('strings.replace_n', 1, vals[0], 'object');
    const s = operandOf('strings.replace_n', 2, vals[1], STR);
    const pairs = [];
    for (const [k, v] of patterns.entries()) {
      if (!isString(k)) throw operandError('strings.replace_n', 1, 'non-string key found in pattern object');
      if (!isString(v)) throw operandError('strings.replace_n', 1, 'non-string value found in pattern object');
      pairs.push([k, v]);
    }
    // OPA v1.23.0: one pass over the value; at each position the first matching pattern (in the object's sorted key
    // order) is applied and scanning continues after it (Go strings.Replacer, no overlapping matches).
    const cs = runes(s);
    const pats = pairs.map(([k, v]) => [runes(k), runes(v)]);
    const out = [];
    let i = 0;
    while (i <= cs.length) {
      if (i === cs.length) {
        // end of the value: only the empty pattern (if any) still matches, once
        for (const [old, rep] of pats) if (old.length === 0) out.push(...rep);
        break;
      }
      let done = false;
      for (const [old, rep] of pats) {
        if (old.length === 0) {
          out.push(...rep); // the empty pattern matches every boundary and never advances
          continue;
        }
        if (old.length > cs.length - i) continue;
        let ok = true;
        for (let j = 0; j < old.length; j++) if (cs[i + j] !== old[j]) { ok = false; break; }
        if (ok) {
          out.push(...rep);
          i += old.length;
          done = true;
          break;
        }
      }
      if (!done) {
        out.push(cs[i]);
        i++;
      }
    }
    return out.join('');
  },
});

defineBuiltin('substring', {
  fn: (vals) => {
    const s = operandOf('substring', 1, vals[0], STR);
    const start = toBigInt(vals[1]);
    if (start === null) throw operandTypeError('substring', 2, vals[1], 'integer');
    const length = toBigInt(vals[2]);
    if (length === null) throw operandTypeError('substring', 3, vals[2], 'integer');
    const cs = runes(s);
    if (start < 0n) throw builtinError('substring', 'negative offset');
    if (start > BigInt(cs.length) && length > 0n) throw builtinError('substring', 'start index out of range');
    if (length < 0n) return cs.slice(Number(start)).join(''); // negative length: the rest of the string
    return cs.slice(Number(start), Number(start + length)).join('');
  },
});
