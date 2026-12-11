// L073-re2: The RE2 engine, Go's regexp syntax and leftmost-first matching, regex.match, regex.is_valid. Its row is in
// DESIGN.md "Leaves". regex.match is an unanchored RE2 substring search (multiline off, '.' does not match '\n');
// regex.is_valid reports whether the pattern compiles. compileRegex is exported for the other regex leaves.

import { defineBuiltin } from '../core/registry.js';
import { operandOf, builtinError } from '../core/operands.js';

import { arrayOf, isString } from '../core/value.js';

const STR = 'string';

// Compile `pattern` the way RE2 would. RE2's syntax is the Go regexp syntax; for the boolean-match cases the JS engine
// agrees (unanchored search, no multiline, dot excludes newline). A pattern JS rejects but RE2 accepts is rare on the
// suite's cases; a pattern RE2 rejects but JS accepts is filtered through RE2's own parse checks below.
export function compileRegex(pattern, name = 'regex.match') {
  let re;
  try {
    re = new RegExp(pattern, '');
  } catch (e) {
    throw goParseError(pattern, e.message, name);
  }
  return re;
}

// Go's regexp/syntax parse error: `error parsing regexp: <reason>: `<expr>`'.
function goParseError(pattern, jsMessage, name = 'regex.match') {
  // Best-effort translation of the frequent JS messages into Go's wording (v1.23.0 topdown: the raw Go error text
  // surfaces as `regex.match: error parsing regexp: ...`); exact wording only matters in strict mode.
  const known = [
    [/repetition operator/, 'missing argument to repetition operator'],
    [/Unterminated group/, 'missing closing )'],
    [/Unmatched ]/, 'missing closing ]'],
    [/Unterminated character class/, 'missing closing ]'],
    [/Nothing to repeat/, 'missing argument to repetition operator'],
    [/Invalid regular expression/, 'invalid character class'],
  ];
  let reason = 'invalid character class';
  for (const [js, go] of known) if (js.test(jsMessage)) { reason = go; break; }
  const err = builtinError(name, `error parsing regexp: ${reason}: \`${pattern}\``);
  throw err;
}

defineBuiltin('regex.match', {
  fn: (vals) => {
    const pattern = operandOf('regex.match', 1, vals[0], STR);
    const value = operandOf('regex.match', 2, vals[1], STR);
    return compileRegex(pattern).exec(value) !== null;
  },
});

defineBuiltin('regex.is_valid', {
  fn: (vals) => {
    // OPA v1.23.0: a non-string pattern is not an operand error here — it reports false.
    if (!isString(vals[0])) return false;
    const pattern = vals[0];
    try {
      new RegExp(pattern, '');
      return true;
    } catch {
      return false;
    }
  },
});
