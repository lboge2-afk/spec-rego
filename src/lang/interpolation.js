// L036-interpolation: Template strings `$"…{expr}…"` and `` $`…` `` (DESIGN.md "Leaves"). The
// lexeme `$` scans the whole template as one token (a `$` before anything but a quote is not a
// template); the term hook splits it into literal text and `{expr}` interpolations — a `\{` is a
// literal brace, the quoted form decodes its escapes, the raw `` $` `` form keeps every other
// backslash — and parses each expression as a query of its own. The values become text where
// every evaluation funnels through: a string part as itself, any other value as its Rego text,
// an undefined part as `<undefined>`; a pattern position matches the built string, binding the
// variables of a single unresolved part to the middle of it.

import { CODES, regoError } from '../core/errors.js';
import { defineBuiltin, defineLexeme, defineMatch, defineNode, defineSyntax } from '../core/registry.js';
import { first, match } from '../core/eval.js';
import { textOf } from '../core/text.js';
import { equal, isObject, objectOf } from '../core/value.js';
import { parseQuery } from '../parser/parser.js';

const UNDEFINED_TEXT = '<undefined>';

const ESCAPES = { n: '\n', t: '\t', r: '\r', '"': '"', "'": "'", '\\': '\\', a: '\a', b: '\b', f: '\f', v: '\v' };

/** The token of a template string: the scanner sits on `$`, a quote follows. */
export function lexTemplate(s, nl) {
  const start = s.pos;
  const line = s.line;
  const col = s.col;
  s.advance();
  const quoteCh = s.peek();
  if (quoteCh !== '"' && quoteCh !== '`') s.fail('expected template string after "$"');
  s.advance();
  const value = scanTemplateBody(s, quoteCh);
  return { type: 'template', value, text: s.source.slice(start, s.pos), start, end: s.pos, line, col, nl, raw: quoteCh === '`' };
}

/** The body of a template opened with `quoteCh`, scanned to its closing quote (which is consumed). */
function scanTemplateBody(s, quoteCh) {
  let value = '';
  let depth = 0;
  for (;;) {
    if (s.eof()) s.fail('unterminated template string');
    const ch = s.advance();
    if (quoteCh === '"' && ch === '\\') {
      if (s.eof()) s.fail('unterminated template string');
      value += ch + s.advance();
      continue;
    }
    if (ch === quoteCh && depth <= 0) return value;
    if (quoteCh === '"' && depth > 0 && ch === '"') {
      // a string literal inside an interpolation: it runs to its own closing quote
      value += ch;
      while (!s.eof() && s.peek() !== '"') {
        const c = s.advance();
        value += c;
        if (c === '\\') {
          if (s.eof()) s.fail('unterminated template string');
          value += s.advance();
        }
      }
      if (s.eof()) s.fail('unterminated template string');
      value += s.advance();
      continue;
    }
    if (ch === '$' && (s.peek() === '"' || s.peek() === '`')) {
      // a nested template: its own body, scanned to its own closing quote
      const nested = s.peek();
      value += ch + s.advance();
      value += `${scanTemplateBody(s, nested)}${nested}`;
      continue;
    }
    if (quoteCh === '"') {
      if (ch === '{') depth += 1;
      if (ch === '}') depth = Math.max(0, depth - 1);
    }
    value += ch;
  }
}

/** Index after the quoted string at `i` (`src[i]` is '"'), or -1. */
function afterString(src, i) {
  i += 1;
  while (i < src.length) {
    if (src[i] === '\\') {
      i += 2;
      continue;
    }
    if (src[i] === '"') return i + 1;
    i += 1;
  }
  return -1;
}

/** Index after the raw string at `i` (`src[i]` is '`'), or -1. */
function afterRaw(src, i) {
  i += 1;
  while (i < src.length) {
    if (src[i] === '\\') {
      i += 2;
      continue;
    }
    if (src[i] === '`') return i + 1;
    i += 1;
  }
  return -1;
}

/** Index after the template at `i` (`src[i]` is '$', a quote follows), or -1. */
function afterTemplate(src, i) {
  const q = src[i + 1];
  let depth = 0;
  let j = i + 2;
  while (j < src.length) {
    const ch = src[j];
    if (q === '"') {
      if (ch === '\\') {
        j += 2;
        continue;
      }
      if (ch === '{') depth += 1;
      if (ch === '}') depth -= 1;
      if (ch === '"' && depth <= 0) return j + 1;
      if (ch === '$' && (src[j + 1] === '"' || src[j + 1] === '`')) {
        const next = afterTemplate(src, j);
        if (next === -1) return -1;
        j = next;
        continue;
      }
      if (ch === '"' && depth > 0) {
        const next = afterString(src, j);
        if (next === -1) return -1;
        j = next;
        continue;
      }
      j += 1;
      continue;
    }
    if (ch === '\\' && src[j + 1] === '`') {
      j += 2;
      continue;
    }
    if (ch === '$' && (src[j + 1] === '"' || src[j + 1] === '`')) {
      const next = afterTemplate(src, j);
      if (next === -1) return -1;
      j = next;
      continue;
    }
    if (ch === '`') return j + 1;
    j += 1;
  }
  return -1;
}

/** Where the `{` at `open` closes, strings and nested templates skipped, or -1. */
function closeOf(src, open) {
  let depth = 1;
  let i = open + 1;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '"') {
      const next = afterString(src, i);
      if (next === -1) return -1;
      i = next;
      continue;
    }
    if (ch === '`') {
      const next = afterRaw(src, i);
      if (next === -1) return -1;
      i = next;
      continue;
    }
    if (ch === '$' && (src[i + 1] === '"' || src[i + 1] === '`')) {
      const next = afterTemplate(src, i);
      if (next === -1) return -1;
      i = next;
      continue;
    }
    if (ch === '{') depth += 1;
    if (ch === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
    i += 1;
  }
  return -1;
}

/** The parts of the template token: literal text and parsed `{expr}` terms. */
function partsOf(p, tok) {
  const src = tok.value;
  console.error('SRC', JSON.stringify(src));
  const raw = tok.raw === true;
  const parts = [];
  let buf = '';
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '\\' && src[i + 1] === '{') {
      buf += '{';
      i += 2;
      continue;
    }
    if (ch === '\\' && !raw) {
      buf += ESCAPES[src[i + 1]] ?? `\\${src[i + 1] ?? ''}`;
      i += 2;
      continue;
    }
    if (ch === '{') {
      const close = closeOf(src, i);
      if (close === -1) throw regoError(CODES.parse, 'unterminated { in template string');
      const inner = src.slice(i + 1, close);
      const lits = parseQuery(inner);
      if (lits.length !== 1 || lits[0].kind !== 'Expr') {
        throw regoError(CODES.parse, 'expected one expression in template string');
      }
      if (buf !== '') {
        parts.push(buf);
        buf = '';
      }
      // A part carrying `with` modifiers rides in a one-item array term: the compiler's term
      // resolver resolves the item and spreads the wrapper, so the modifiers survive to evaluation.
      parts.push(lits[0].with.length > 0
        ? { kind: 'ArrayTerm', text: tok.text, items: [lits[0].term], withs: lits[0].with }
        : lits[0].term);
      i = close + 1;
      continue;
    }
    buf += ch;
    i += 1;
  }
  if (buf !== '') parts.push(buf);
  return parts;
}

/** The text the template's part values build: a string as itself, else its Rego text. */
export function templateText(values) {
  return values.map((v) => (typeof v === 'string' ? v : textOf(v))).join('');
}

/** A document set at a ground path, others kept (what `with` replaces). */
function setAtPath(doc, path, value) {
  if (path.length === 0) return value;
  const [head, ...rest] = path;
  const pairs = isObject(doc) ? doc.entries().filter(([k]) => !equal(k, head)) : [];
  const child = isObject(doc) ? doc.get(head) : undefined;
  pairs.push([head, setAtPath(child, rest, value)]);
  return objectOf(pairs);
}

/** The value of a `with`-carrying part: its term under the context the modifiers derive. */
function partValue(part, env) {
  const term = part.items[0];
  let ctx = env.ctx;
  for (const { target, value } of part.withs.slice(0, 1)) {
    const v = first(value, env)?.[0];
    if (v === undefined) return undefined;
    const path = target.path.map((s) => (s.kind === 'Scalar' ? s.value : undefined));
    if (path.includes(undefined)) return undefined;
    if (target.head.name === 'input') ctx = ctx.derive({ input: setAtPath(ctx.input, path, v) });
    else if (target.head.name === 'data') ctx = ctx.derive({ data: setAtPath(ctx.data, path, v) });
    else return undefined;
  }
  return first(term, env.withContext(ctx))?.[0];
}

defineBuiltin('internal.template_string', { fn: templateText });

/** The [value, env] pairs of a Template term: the parts' values joined into one string. */
function* evalTemplate(node, env) {
  const values = [];
  for (const part of node.parts) {
    if (typeof part === 'string') {
      values.push(part);
      continue;
    }
    let val;
    if (part.withs !== undefined) {
      val = partValue(part, env);
    } else {
      val = first(part, env)?.[0];
    }
    values.push(val === undefined ? UNDEFINED_TEXT : val);
  }
  yield [templateText(values), env];
}

/** The envs under which the template string equals the known string, one unresolved part binding. */
function* matchTemplate(term, value, env) {
  if (typeof value !== 'string') return;
  const segs = [];
  let holes = 0;
  let hole = -1;
  let index = 0;
  for (const part of term.parts) {
    if (typeof part === 'string') {
      segs.push(part);
    } else {
      const val = first(part, env)?.[0];
      if (val === undefined) {
        holes += 1;
        hole = index;
        segs.push(null);
      } else {
        segs.push(typeof val === 'string' ? val : textOf(val));
      }
    }
    index += 1;
  }
  if (holes > 1) return;
  if (holes === 0) {
    if (segs.join('') === value) yield env;
    return;
  }
  const before = segs.slice(0, hole).join('');
  const after = segs.slice(hole + 1).join('');
  if (!value.startsWith(before) || !value.endsWith(after)) return;
  if (value.length < before.length + after.length) return;
  const middle = value.slice(before.length, value.length - after.length);
  yield* match(term.parts[hole], middle, env);
}

defineLexeme('$', lexTemplate);
defineSyntax('term', 'template', (p, tok) => ({ kind: 'Template', text: tok.text, parts: partsOf(p, tok), multiline: tok.raw === true }));
defineNode('Template', evalTemplate);
defineMatch('Template', matchTemplate);
