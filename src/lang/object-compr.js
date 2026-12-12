// L028-object-compr: Object comprehensions `{k: v | body}` (DESIGN.md "Leaves"). Under each env
// its body holds, the key and the value take their values; each key/value pair enters the object,
// a key met once more keeping the first value it took. Rebased onto the post-L009/L010/L012 head:
// the house parser takes `|` as an infix operator while it reads a bracket's first term, so this
// leaf registers the pipe (kept out of the way of every term that is not a comprehension: a pipe
// inside brackets is left for the bracket's own `|` reading, a pipe outside them keeps the parser
// core's union reading). The registrations here keep the leaf's own tables whole.

import { CODES, regoError } from '../core/errors.js';
import { defineNode, defineSyntax, syntaxOf } from '../core/registry.js';
import { equal, objectOf } from '../core/value.js';
import { evalBody, evaluate } from '../core/eval.js';
import { makeBuiltinRef, parseTermImpl } from '../parser/expr.js';
import { infixBuiltin } from '../core/catalogue.js';

/** The [value, env] pairs of an ObjectCompr term: the object of every key/value pair, a key met
 * twice with different values raising OPA's object key conflict. */
function* evalObjectCompr(node, env) {
  const pairs = [];
  for (const e of evalBody(node.body, env)) {
    for (const [k, e1] of evaluate(node.key, e)) {
      for (const [v] of evaluate(node.value, e1)) {
        for (const [k0, v0] of pairs) {
          if (equal(k, k0) && !equal(v, v0)) {
            throw regoError(CODES.evalConflict, 'object keys must be unique');
          }
        }
        pairs.push([k, v]);
      }
    }
  }
  yield [objectOf(pairs), env];
}

defineSyntax('comprehension', 'object', (p, pair, tok) => {
  return { kind: 'ObjectCompr', text: p.text(tok), key: pair[0], value: pair[1], body: p.parseBody('}') };
});
defineNode('ObjectCompr', evalObjectCompr);

// The bracket a pipe is enclosed in, read backwards over the tokens: the nearest opener no closer
// has matched, and, for a brace, whether a `:` separates a key from the pipe (an object
// comprehension). A pipe in no bracket at all is none of this leaf's business.
function enclosingBracket(p) {
  let depth = 0;
  let colon = false;
  for (let i = p.pos - 2; i >= 0; i--) {
    const value = p.tokens[i].value;
    if (depth === 0 && p.tokens[i].nl) return null; // a newline outside any bracket: the rule body, not a comprehension's
    if (value === '}' || value === ']' || value === ')') depth += 1;
    else if (value === '{' || value === '[' || value === '(') {
      if (depth === 0) return { value, colon };
      depth -= 1;
    } else if (value === ':' && depth === 0) colon = true;
  }
  return null;
}

// `|` has no infix meaning in Rego v1 (the bitwise operators are out of scope), so the parser
// core would otherwise take it as one and never leave it for the bracket's own `|` reading. This
// entry answers the left term untouched and turns the pipe back into the bracket's: the token's
// type leaves the parser core's infix table (only `punct` and `keyword` tokens are infix there)
// while its key stays `|` (a token's key is its text for `punct` and `keyword`, its type
// otherwise), so the bracket parsing that read the term offers the pipe to the `comprehension`
// table. A pipe in no bracket keeps the parser core's union reading. Whichever comprehension leaf
// loads first owns the entry, so the table stays defined once.
if (syntaxOf('infix', '|') === undefined) {
  defineSyntax('infix', '|', (p, left, tok) => {
    const open = enclosingBracket(p);
    if (open === null || open.value === '(') {
      const right = parseTermImpl(p, 31);
      return { kind: 'Call', text: `${left.text} | ${right.text}`, fn: makeBuiltinRef(infixBuiltin('|')), args: [left, right], target: null, infix: '|' };
    }
    Object.assign(tok, { type: '|', value: '|', text: '|' });
    p.pos -= 1;
    return left;
  });
}
