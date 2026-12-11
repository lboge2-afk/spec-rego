// L079-glob: glob.match, glob.quote_meta — gobwas/glob syntax and semantics (OPA v1.23.0 topdown/glob.go).
import { defineBuiltin } from '../core/registry.js';
import { operandOf, operandTypeError, builtinError } from '../core/operands.js';
import { arrayOf, isString, typeName } from '../core/value.js';

const STR = 'string';

// AST nodes: {t:'lit', c}, {t:'class', neg, items:[ch|[lo,hi]]}, {t:'any'}, {t:'super'}, {t:'group', alts:[[node...]]}
function parse(pattern, seps) {
  let i = 0;
  function peek() { return pattern[i]; }
  function parseSeq(stop) {
    const nodes = [];
    while (i < pattern.length) {
      const c = pattern[i];
      if (c === stop) break;
      if (c === '\\') {
        i += 1;
        if (i >= pattern.length) throw globSyntax(i, 'unexpected end of input');
        nodes.push({ t: 'lit', c: pattern[i] }); i += 1;
      } else if (c === '*') {
        if (pattern[i + 1] === '*') { nodes.push({ t: 'super' }); i += 2; }
        else { nodes.push({ t: 'any' }); i += 1; }
      } else if (c === '?') { nodes.push({ t: 'any1' }); i += 1; }
      else if (c === '[') {
        i += 1;
        const neg = peek() === '!' || peek() === '^';
        if (neg) i += 1;
        const items = [];
        let closed = false;
        while (i < pattern.length) {
          if (pattern[i] === ']' && items.length > 0) { closed = true; i += 1; break; }
          let lo = pattern[i];
          if (lo === '\\') { i += 1; if (i >= pattern.length) throw globSyntax(i, 'unexpected end of input'); lo = pattern[i]; }
          i += 1;
          if (peek() === '-' && pattern[i + 1] !== ']') {
            i += 1;
            let hi = pattern[i];
            if (hi === '\\') { i += 1; hi = pattern[i]; }
            i += 1;
            items.push([lo, hi]);
          } else items.push(lo);
        }
        if (!closed) throw globSyntax(i, 'unexpected end of input');
        nodes.push({ t: 'class', neg, items });
      } else if (c === '{') {
        i += 1;
        const alts = [parseSeq(',')],
          buf = [];
        while (true) {
          if (i >= pattern.length) throw globSyntax(i, 'unexpected end of input');
          const ch = pattern[i];
          if (ch === ',') { i += 1; buf.push(parseSeq(',')); alts.push(buf.pop()); continue; }
          break;
        }
        if (peek() !== '}') {
          // gobwas allows nested braces; recurse
          const inner = parseSeq('}');
          buf.push(inner);
          if (peek() !== '}') throw globSyntax(i, 'unexpected end of input');
        }
        i += 1;
        if (buf.length) alts.push(...buf);
        nodes.push({ t: 'group', alts });
      } else if (c === '}') {
        throw globSyntax(i, "unexpected `}`");
      } else { nodes.push({ t: 'lit', c }); i += 1; }
    }
    if (stop !== undefined && i >= pattern.length) throw globSyntax(i, 'unexpected end of input');
    return nodes;
  }
  // top-level: parse whole pattern; stray '}' is a syntax error like gobwas
  const nodes = [];
  while (i < pattern.length) {
    const c = pattern[i];
    if (c === '}') throw globSyntax(i, "unexpected `}`");
    if (c === '{') {
      // parse balanced group
      let depth = 0, j = i, inEsc = false;
      for (; j < pattern.length; j++) {
        const ch = pattern[j];
        if (inEsc) { inEsc = false; continue; }
        if (ch === '\\') { inEsc = true; continue; }
        if (ch === '{') depth += 1;
        else if (ch === '}') { depth -= 1; if (depth === 0) break; }
      }
      if (j >= pattern.length) throw globSyntax(j, 'unexpected end of input');
      const sub = parse(pattern.slice(i + 1, j), seps);
      nodes.push({ t: 'group', alts: splitAlts(sub) });
      i = j + 1;
    } else {
      // parse the rest until next '{' or '}'
      let j = i, inEsc = false;
      for (; j < pattern.length; j++) {
        const ch = pattern[j];
        if (inEsc) { inEsc = false; continue; }
        if (ch === '\\') { inEsc = true; continue; }
        if (ch === '{' || ch === '}') break;
      }
      // parse segment [i, j)
      let k = i;
      while (k < j) {
        const segStart = k;
        const c2 = pattern[k];
        if (c2 === '\\') {
          k += 1;
          if (k >= pattern.length) throw globSyntax(k, 'unexpected end of input');
          nodes.push({ t: 'lit', c: pattern[k] }); k += 1;
        } else if (c2 === '*') {
          if (pattern[k + 1] === '*') { nodes.push({ t: 'super' }); k += 2; }
          else { nodes.push({ t: 'any' }); k += 1; }
        } else if (c2 === '?') { nodes.push({ t: 'any1' }); k += 1; }
        else if (c2 === '[') {
          k += 1;
          const neg = pattern[k] === '!';
          if (neg) k += 1;
          const items = [];
          let closed = false;
          while (k < pattern.length) {
            if (pattern[k] === ']' && items.length > 0) { closed = true; k += 1; break; }
            let lo = pattern[k];
            if (lo === '\\') { k += 1; if (k >= pattern.length) throw globSyntax(k, 'unexpected end of input'); lo = pattern[k]; }
            k += 1;
            if (pattern[k] === '-' && pattern[k + 1] !== ']') {
              k += 1;
              let hi = pattern[k];
              if (hi === '\\') { k += 1; hi = pattern[k]; }
              k += 1;
              items.push([lo, hi]);
            } else items.push(lo);
          }
          if (!closed) throw globSyntax(k, 'unexpected end of input');
          nodes.push({ t: 'class', neg, items });
        } else { nodes.push({ t: 'lit', c: c2 }); k += 1; }
      }
      i = j;
    }
  }
  return nodes;
}

function splitAlts(nodes) {
  const alts = [[]];
  for (const n of nodes) {
    if (n.t === 'lit' && n.c === ',') { alts.push([]); continue; }
    alts[alts.length - 1].push(n);
  }
  return alts;
}

function globSyntax(pos, msg) {
  return builtinError('glob.match', `glob: syntax error at ${pos}: ${msg}`);
}

function matchNodes(nodes, s, si, memo, seps) {
  const key = nodes.length + ':' + si;
  if (memo.has(key)) return memo.get(key);
  const res = matchRun(nodes, 0, s, si, memo, seps);
  memo.set(key, res);
  return res;
}
function matchRun(nodes, ni, s, si, memo, seps) {
  if (ni === nodes.length) return si === s.length;
  const n = nodes[ni];
  if (n.t === 'lit') {
    return s[si] === n.c && matchRun(nodes, ni + 1, s, si + 1, memo, seps);
  }
  if (n.t === 'any') {
    for (let j = si; j <= s.length; j++) {
      if (matchRun(nodes, ni + 1, s, j, memo, seps)) return true;
      if (j < s.length && seps.has(s[j])) break;
    }
    return false;
  }
  if (n.t === 'super') {
    for (let j = si; j <= s.length; j++) {
      if (matchRun(nodes, ni + 1, s, j, memo, seps)) return true;
    }
    return false;
  }
  if (n.t === 'any1') {
    if (si >= s.length) return false;
    if (seps.has(s[si])) return false;
    return matchRun(nodes, ni + 1, s, si + 1, memo, seps);
  }
  if (n.t === 'class') {
    if (si >= s.length) return false;
    let hit = false;
    for (const it of n.items) {
      if (Array.isArray(it)) { if (s[si] >= it[0] && s[si] <= it[1]) hit = true; }
      else if (s[si] === it) hit = true;
    }
    if (hit === n.neg) return false;
    return matchRun(nodes, ni + 1, s, si + 1, memo, seps);
  }
  if (n.t === 'group') {
    for (const alt of n.alts) {
      // alt nodes then remaining nodes
      const rest = [...alt, ...nodes.slice(ni + 1)];
      if (matchRun(rest, 0, s, si, memo, seps)) return true;
    }
    return false;
  }
  return false;
}

function separatorsOf(delimArg) {
  if (delimArg === null || delimArg === undefined) return new Set();
  if (!Array.isArray(delimArg)) throw operandTypeError('glob.match', 2, delimArg, 'array[string]');
  const seps = new Set();
  for (const d of delimArg) {
    if (!isString(d)) throw operandTypeError('glob.match', 2, d, 'array[string]');
    for (const ch of d) seps.add(ch);
  }
  if (seps.size === 0) seps.add('.');
  return seps;
}

defineBuiltin('glob.match', {
  fn: (vals) => {
    const pattern = operandOf('glob.match', 1, vals[0], STR);
    let matchArg = vals[2];
    if (!isString(matchArg)) throw operandOf('glob.match', 3, matchArg, STR);
    const seps = separatorsOf(vals[1]);
    const ast = parse(pattern, seps);
    return matchNodes(ast, matchArg, 0, new Map(), seps);
  },
});

defineBuiltin('glob.quote_meta', {
  fn: (vals) => {
    const s = operandOf('glob.quote_meta', 1, vals[0], STR);
    let out = '';
    for (const ch of s) {
      if ('\\*?[]{}'.includes(ch)) out += '\\' + ch;
      else out += ch;
    }
    return out;
  },
});
