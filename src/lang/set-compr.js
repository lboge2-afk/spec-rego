// L027-set-compr: Set comprehensions `{t | body}` (DESIGN.md "Leaves"). Like the array form, the
// term takes every value it has under each env its body holds; the values are the set's elements,
// a composite value included (`{[x | …]}` of pairs). Rebased onto the post-L009/L010/L012 head:
// the house parser takes `|` as an infix operator while it reads a bracket's first term, so this
// leaf registers the pipe (kept out of the way of every term that is not a comprehension: a pipe
// inside brackets is left for the bracket's own `|` reading, a pipe outside them keeps the parser
// core's union reading). The registrations here keep the leaf's own tables whole.

import { defineNode, defineSyntax, syntaxOf } from '../core/registry.js';
import { setOf } from '../core/value.js';
import { evalBody, evaluate } from '../core/eval.js';
import { makeBuiltinRef, parseTermImpl } from '../parser/expr.js';
import { infixBuiltin } from '../core/catalogue.js';

/** The [value, env] pairs of a SetCompr term: the set of every term value under every body env. */
function* evalSetCompr(node, env) {
  const vals = [];
  for (const e of evalBody(node.body, env)) {
    for (const [v] of evaluate(node.term, e)) vals.push(v);
  }
  yield [setOf(vals), env];
}

defineSyntax('comprehension', 'set', (p, first, tok) => {
  return { kind: 'SetCompr', text: p.text(tok), term: first, body: p.parseBody('}') };
});
defineNode('SetCompr', evalSetCompr);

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
