// L061-sprintf: sprintf — Go's fmt verbs, flags, width and precision over Rego values, exactly as
// OPA v1.23.0 v1/topdown/strings.go builtinSprintf does it: it converts every operand to a GO value
// and hands the lot to fmt.Sprintf. The conversions (probed + read from source):
//   number whose TEXT has '.', 'e' or 'E' -> float64 (overflow: keep the raw TEXT, so %v(2e308) = "2e308");
//   integer text -> int64 when it fits, else big.Int; string -> string;
//   boolean/null -> ast.Value.String() as a STRING ("true"/"false"/"null");
//   array/object/set -> ast value String() ("[1, 2]", {"a": 1}, {1, 2}, "set()" when empty, strings quoted).
// Everything below reproduces Go's fmt for the verbs Go applies to those types, including badverb
// %!verb(type=value) and the int-with-float-verb precision zero-padding (%.3f of 0 -> "%!f(int64=000)").
// No Date, no Intl, no node: imports — pure JS (BigInt for exact float decimal expansion).

import { defineBuiltin } from '../core/registry.js';
import { operandError, operandOf } from '../core/operands.js';
import { RegoNumber } from '../core/number.js';
import { isSet, typeName } from '../core/value.js';

const LEAF = 'L061-sprintf';
const NAME = 'sprintf';

// ---------------------------------------------------------------- Go value conversion (OPA's rules)

/** ast-style String() of a composite value (what OPA feeds fmt as a plain string). */
function astString(v) {
  if (typeof v === 'string') return goQuote(v);
  if (v instanceof RegoNumber) return v.text;
  if (Array.isArray(v)) return '[' + v.map(astString).join(', ') + ']';
  if (isSet(v)) {
    const xs = [...v].map(astString);
    return xs.length === 0 ? 'set()' : '{' + xs.join(', ') + '}';
  }
  if (v !== null && typeof v === 'object') return '{' + v.entries().map(([k, x]) => `${astString(k)}: ${astString(x)}`).join(', ') + '}';
  return goQuote(v); // string (a nested string term inside a composite)
}

/** Go strconv.Quote for the strings ast prints inside composites. */
function goQuote(s) {
  let out = '"';
  for (const ch of s) {
    const c = ch.codePointAt(0);
    if (ch === '"') out += '\\"';
    else if (ch === '\\') out += '\\\\';
    else if (c === 7) out += '\\a';
    else if (c === 8) out += '\\b';
    else if (c === 12) out += '\\f';
    else if (c === 10) out += '\\n';
    else if (c === 13) out += '\\r';
    else if (c === 9) out += '\\t';
    else if (c === 11) out += '\\v';
    else if (c < 0x20 || c === 0x7f) out += '\\x' + c.toString(16).padStart(2, '0');
    else out += ch;
  }
  return out + '"';
}

// OPA's conversion (see goArg).

/** The Go argument for a Rego value, per builtinSprintf: {kind, name, s} with kind int|big|float|string. */
function goArg(v) {
  if (typeof v === 'string') return { kind: 'string', name: 'string', v };
  if (v === null || typeof v === 'boolean') return { kind: 'string', name: 'string', v: v === null ? 'null' : String(v) };
  // numbers: RegoNumber — its text decides (isFloatNumber).
  const text = v.text;
  if (/[.eE]/.test(text)) {
    const f = Number(text);
    if (Number.isFinite(f)) return { kind: 'float', name: 'float64', v: f, negZero: Object.is(f, -0) };
    return { kind: 'string', name: 'string', v: text }; // overflow: the raw text
  }
  const b = BigInt(text);
  if (b >= -9223372036854775808n && b <= 9223372036854775807n) return { kind: 'int', name: 'int64', v: b };
  return { kind: 'big', name: 'big.Int', v: b };
}

/** The Go argument for a composite: ast String() as a plain string. */
function goArgComposite(v) {
  return { kind: 'string', name: 'string', v: astString(v) };
}

// ---------------------------------------------------------------- exact float decimal digits

/** {neg, digits, dp} of |f| exactly: value = 0.digits x 10^dp with digits without trailing zeros. */
function exactDigits(f) {
  const neg = f < 0 || Object.is(f, -0);
  if (f === 0) return { neg, digits: '0', dp: 1 };
  const buf = new DataView(new ArrayBuffer(8));
  buf.setFloat64(0, f);
  const bits = buf.getBigUint64(0);
  const rawExp = Number((bits >> 52n) & 0x7ffn);
  let mant = bits & ((1n << 52n) - 1n);
  let e2;
  if (rawExp === 0) { e2 = -1074; } else { mant |= 1n << 52n; e2 = rawExp - 1075; }
  let digits;
  let dp;
  if (e2 >= 0) {
    digits = (mant << BigInt(e2)).toString();
    dp = digits.length;
  } else {
    // mant * 2^-k = (mant * 5^k) / 10^k
    const k = -e2;
    digits = (mant * 5n ** BigInt(k)).toString();
    dp = digits.length - k;
  }
  return { neg, digits, dp };
}

/** Shortest round-trip digits of |f| (JS's shortest == Go's): {digits, dp}. */
function shortestDigits(f) {
  const s = Math.abs(f).toString(); // e.g. "1234.5678" | "1.5e-300"
  let m = /^(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/.exec(s);
  let digits = m[1] + (m[2] ?? '');
  let dp = m[1].length + (m[3] ? Number(m[3]) : 0);
  // strip trailing zeros
  digits = digits.replace(/0+$/, '') || '0';
  return { digits, dp };
}

/** Round `digits` so exactly `prec` SIGNIFICANT digits remain ({digits, dp}); half-even on exact ties. */
function roundDigits(digits, dp, prec) {
  if (digits === '0' || prec <= 0) return { digits: '0', dp };
  const first = prec; // index in digits of the first dropped digit (digit i weighs 10^(dp-1-i))
  if (first <= 0) {
    // everything after the cut: the kept part is 0…0 (prec zeros); round iff first dropped >= 5 — the whole rest
    const rest = digits.slice(0);
    const up = rest[0] >= '5';
    return { digits: up ? '1' + '0'.repeat(prec - 1) : '0'.repeat(prec), dp: up ? dp + 1 : dp };
  }
  if (first >= digits.length) return { digits: digits + '0'.repeat(first - digits.length), dp };
  const kept = digits.slice(0, first);
  const drop = digits.slice(first);
  let up;
  if (drop[0] > '5') up = true;
  else if (drop[0] < '5') up = false;
  else up = /[1-9]/.test(drop.slice(1)) || (kept.length > 0 && +kept[kept.length - 1] % 2 === 1); // half-even on exact ties
  if (!up) return { digits: kept, dp };
  let i = kept.length - 1;
  let arr = [...kept];
  for (; i >= 0 && arr[i] === '9'; i--) arr[i] = '0';
  if (i < 0) return { digits: '1' + arr.join(''), dp: dp + 1 };
  arr[i] = String(+arr[i] + 1);
  return { digits: arr.join(''), dp };
}

/** Go 'e' text of exact digits at precision p. */
function fmtE(f, p) {
  const { neg, digits, dp } = exactDigits(f);
  const d = roundDigits(digits, dp, p);
  const mant = d.digits[0] + (p > 0 ? '.' + d.digits.slice(1) : '');
  const exp = d.dp - 1;
  const sign = exp < 0 ? '-' : '+';
  return `${neg ? '-' : ''}${mant}e${sign}${String(Math.abs(exp)).padStart(2, '0')}`;
}

/** Go 'f' text of exact digits at precision p. */
function fmtF(f, p) {
  const { neg, digits, dp } = exactDigits(f);
  if (digits === '0') return (neg ? '-' : '') + '0' + (p > 0 ? '.' + '0'.repeat(p) : '');
  let intPart;
  let fracPart;
  if (dp <= 0) { intPart = '0'; fracPart = '0'.repeat(-dp) + digits; }
  else if (dp >= digits.length) { intPart = digits + '0'.repeat(dp - digits.length); fracPart = ''; }
  else { intPart = digits.slice(0, dp); fracPart = digits.slice(dp); }
  // round at p fraction digits
  let out;
  if (fracPart.length <= p) {
    out = intPart + (p > 0 ? '.' + fracPart + '0'.repeat(p - fracPart.length) : '');
  } else {
    const cut = dp + p;
    const rounded = roundDigits(digits, dp, Math.max(cut, 0));
    const rp = rounded.dp;
    const R = rounded.digits;
    let ri;
    let rf;
    if (rp <= 0) { ri = '0'; rf = '0'.repeat(-rp) + R; }
    else { ri = R.slice(0, rp).padStart(rp, '0'); rf = R.slice(rp); }
    out = (ri || '0') + (p > 0 ? '.' + rf.padEnd(p, '0').slice(0, p) : '');
  }
  return (neg ? '-' : '') + out;
}

/** Go 'g' shortest (%v) text of a float64. */
function fmtGshort(f) {
  const neg = f < 0 || Object.is(f, -0);
  const a = Math.abs(f);
  if (a === 0) return neg ? '-0' : '0';
  let { digits, dp } = shortestDigits(f);
  const exp = dp - 1;
  let out;
  if (exp < -4 || exp >= 6) {
    out = digits[0] + (digits.length > 1 ? '.' + digits.slice(1) : '') + 'e' + (exp < 0 ? '-' : '+') + String(Math.abs(exp)).padStart(2, '0');
  } else if (dp <= 0) {
    out = '0.' + '0'.repeat(-dp) + digits;
  } else if (dp >= digits.length) {
    out = digits + '0'.repeat(dp - digits.length);
  } else {
    out = digits.slice(0, dp) + '.' + digits.slice(dp);
  }
  return (neg ? '-' : '') + out;
}

/** Go 'g'/'G' with explicit precision p (significant digits). */
function fmtGprec(f, p, upper) {
  const neg = f < 0 || Object.is(f, -0);
  const a = Math.abs(f);
  if (a === 0) return (neg ? '-' : '') + '0';
  const { digits, dp } = exactDigits(f);
  const e = fmtE(a, p - 1);
  const m = /^(\d)(?:\.(\d+))?e([+-]\d+)$/.exec(e);
  const exp = Number(m[3]);
  let out;
  if (exp < -4 || exp >= p) {
    out = m[1] + (m[2] ? '.' + m[2] : '') + (upper ? 'E' : 'e') + m[3];
  } else {
    const dd = (m[1] + (m[2] ?? '')).replace(/0+$/, '') || '0';
    if (exp >= 0) {
      const intLen = exp + 1;
      const d2 = dd.padEnd(intLen, '0');
      out = d2.slice(0, intLen) + (d2.length > intLen ? '.' + d2.slice(intLen) : '');
    } else {
      out = '0.' + '0'.repeat(-exp - 1) + dd;
    }
  }
  return (neg ? '-' : '') + out;
}

/** Go %x/%X hex float of a float64. */
function fmtHexFloat(f, upper) {
  if (f === 0) return Object.is(f, -0) ? '-0' : '0';
  const neg = f < 0 || Object.is(f, -0);
  const buf = new DataView(new ArrayBuffer(8));
  buf.setFloat64(0, f);
  const bits = buf.getBigUint64(0);
  const rawExp = Number((bits >> 52n) & 0x7ffn);
  let mant = bits & ((1n << 52n) - 1n);
  let exp;
  if (rawExp === 0) exp = -1022; else { mant |= 1n << 52n; exp = rawExp - 1023; }
  let frac = mant.toString(16).padStart(13, '0').replace(/0+$/, '');
  const p = upper ? 'P' : 'p';
  return `${neg ? '-' : ''}0x1${frac ? '.' + (upper ? frac.toUpperCase() : frac) : ''}${p}${exp < 0 ? '-' : '+'}${String(Math.abs(exp)).padStart(2, '0')}`;
}

// ---------------------------------------------------------------- Go fmt core

const runes = (s) => [...s];

function pad(s, width, left, zero) {
  const w = width - runes(s).length;
  if (w <= 0) return s;
  const fill = zero && !left ? '0'.repeat(w) : ' '.repeat(w);
  return left ? s + fill : fill + s;
}

/** Format an int (int64 or big.Int) with verb; returns null when the verb is bad for ints. */
function fmtInt(a, verb, flags, width, prec) {
  const b = a.v;
  const neg = b < 0n;
  const mag = neg ? -b : b;
  let digits;
  let prefix = '';
  switch (verb) {
    case 'd': digits = mag.toString(); break;
    case 'b': digits = mag.toString(2); break;
    case 'o': digits = mag.toString(8); if (flags.includes('#')) prefix = '0'; break;
    case 'x': digits = mag.toString(16); if (flags.includes('#')) prefix = '0x'; break;
    case 'X': digits = mag.toString(16).toUpperCase(); if (flags.includes('#')) prefix = '0X'; break;
    case 'v': digits = mag.toString(); break;
    case 's': if (a.kind !== 'big') return null; digits = mag.toString(); break; // big.Int is a Go Stringer
    case 'c': {
      let c = Number(b);
      if (c < 0 || c > 0x10ffff || (c >= 0xd800 && c <= 0xdfff)) c = 0xfffd;
      return pad(String.fromCodePoint(c), width, flags.includes('-'), false);
    }
    case 'q': {
      let c = Number(b);
      if (c < 0 || c > 0x10ffff || (c >= 0xd800 && c <= 0xdfff)) return `'${'\\ufffd'}'`;
      return pad("'" + goQuote(String.fromCodePoint(c)).slice(1, -1) + "'", width, flags.includes('-'), false);
    }
    case 'U': return pad('U+' + b.toString(16).toUpperCase().padStart(4, '0'), width, flags.includes('-'), false);
    default: return null;
  }
  if (flags.includes('+') && !neg) prefix = (verb === 'x' && flags.includes('#') ? '0x' : verb === 'X' && flags.includes('#') ? '0X' : '') + '+';
  else if (flags.includes(' ') && !neg && 'dvboxX'.includes(verb)) prefix = prefix + ' ';
  let body = (neg ? '-' : '') + prefix + digits;
  if (prec !== undefined && verb !== 'c' && verb !== 'q' && verb !== 'U') {
    const w = prec - digits.length;
    if (w > 0) body = (neg ? '-' : '') + prefix + '0'.repeat(w) + digits;
  }
  return pad(body, width, flags.includes('-'), flags.includes('0') && !flags.includes('-'));
}

/** Format a float with verb; null when bad. */
function fmtFloat(a, verb, flags, width, prec) {
  const f = a.v;
  const plus = flags.includes('+');
  const space = flags.includes(' ');
  const signOf = (s) => (s.startsWith('-') ? s : (plus ? '+' + s : space ? ' ' + s : s));
  switch (verb) {
    case 'v': case 'g': case 'G': {
      let s;
      if (verb === 'v' && prec === undefined) s = fmtGshort(f);
      else if (verb === 'v') s = fmtGprec(f, Math.max(prec, 1), false);
      else if (prec === undefined || prec >= 0) s = fmtGprec(f, prec === undefined ? -1 : (prec === 0 ? 1 : prec), verb === 'G');
      else s = fmtGshort(f);
      return pad(signOf(s), width, flags.includes('-'), false);
    }
    case 'f': case 'F': {
      const s = fmtF(f, prec === undefined ? 6 : prec);
      return pad(signOf(s), width, flags.includes('-'), false);
    }
    case 'e': case 'E': {
      let s = fmtE(f, prec === undefined ? 6 : prec);
      if (verb === 'E') s = s.replace('e', 'E');
      return pad(signOf(s), width, flags.includes('-'), false);
    }
    case 'x': case 'X': return pad(signOf(fmtHexFloat(f, verb === 'X')), width, flags.includes('-'), false);
    default: return null;
  }
}

/** Badverb body: type + %v-style value (precision zero-pads ints, width spaces inside the parens). */
function badVerbBody(a, verb, width, prec) {
  let v;
  if (a.kind === 'int' || a.kind === 'big') {
    v = a.v.toString();
    if (prec !== undefined && prec > v.length) v = '0'.repeat(prec - v.length) + v;
    if (width > v.length) v = ' '.repeat(width - v.length) + v;
  } else if (a.kind === 'float') {
    v = fmtGshort(a.v);
    if (width > v.length) v = ' '.repeat(width - v.length) + v;
  } else {
    v = a.v;
    if (prec !== undefined && prec < runes(v).length) v = runes(v).slice(0, prec).join('');
    if (width > runes(v).length) v = ' '.repeat(width - runes(v).length) + v;
  }
  return `%!${verb}(${a.name}=${v})`;
}

/** Format a string-typed arg with verb; null when bad. */
function fmtString(a, verb, flags, width, prec) {
  const s = a.v;
  const rs = runes(s);
  let body;
  switch (verb) {
    case 's': case 'v':
      body = prec !== undefined && prec < rs.length ? rs.slice(0, prec).join('') : s;
      return pad(body, width, flags.includes('-'), false);
    case 'q': return pad(goQuote(prec !== undefined && prec < rs.length ? rs.slice(0, prec).join('') : s), width, flags.includes('-'), false);
    case 'x': case 'X': {
      const bytes = new TextEncoder().encode(s);
      const take = prec !== undefined ? Math.min(prec, bytes.length) : bytes.length;
      let h = '';
      for (let i = 0; i < take; i++) h += bytes[i].toString(16).padStart(2, '0');
      if (verb === 'X') h = h.toUpperCase();
      return pad(h, width, flags.includes('-'), false);
    }
    case 't': case 'd': case 'f': case 'e': case 'g': case 'c': case 'b': case 'o': return null;
    default: return null;
  }
}

function badFor(kind, verb) {
  const badInt = !'dvboxXcqU'.includes(verb);
  if (kind === 'int' || kind === 'big') return badInt && !(kind === 'big' && verb === 's');
  if (kind === 'float') return !'vfeEgGxX'.includes(verb);
  return !'svqxX'.includes(verb) && !'d'.includes(verb);
}

function formatOne(a, verb, flags, width, prec) {
  let out = null;
  if (a.kind === 'int' || a.kind === 'big') out = fmtInt(a, verb, flags, width, prec);
  else if (a.kind === 'float') out = fmtFloat(a, verb, flags, width, prec);
  else out = fmtString(a, verb, flags, width, prec);
  if (out === null) out = badVerbBody(a, verb, 0, undefined);
  return out;
}

defineBuiltin(NAME, {
  fn: (vals) => {
    const format = operandOf(NAME, 1, vals[0], 'string');
    operandOf(NAME, 2, vals[1], 'array');
    const args = vals[1].map((v) => (Array.isArray(v) || isSet(v) || (v !== null && typeof v === 'object' && typeof v !== 'string' && !('text' in v)) ? goArgComposite(v) : goArg(v)));
    let out = '';
    let ai = 0;
    let i = 0;
    while (i < format.length) {
      const ch = format[i];
      if (ch !== '%') { out += ch; i++; continue; }
      i++;
      if (format[i] === '%') { out += '%'; i++; continue; }
      if (format[i] === undefined) { out += '%!(NOVERB)'; break; }
      let flags = '';
      while (i < format.length && '+-# 0'.includes(format[i])) { flags += format[i]; i++; }
      let width;
      let m = /^\d+/.exec(format.slice(i));
      if (m) { width = parseInt(m[0], 10); i += m[0].length; }
      let prec;
      if (format[i] === '.') {
        i++;
        m = /^\d+/.exec(format.slice(i));
        prec = m ? parseInt(m[0], 10) : 0;
        if (m) i += m[0].length;
      }
      const verb = format[i];
      if (verb === undefined) { out += '%!(NOVERB)'; break; }
      i++;
      if (verb === '*') {
        // width from args (Go: negative -> left align)
        if (ai < args.length) {
          const w = args[ai++];
          width = typeof w.v === 'bigint' ? Number(w.v) : typeof w.v === 'number' ? w.v : null;
          if (width !== null && width < 0) { flags = flags.includes('-') ? flags : flags + '-'; width = -width; }
        } else out += '%!(MISSING)';
        const verb2 = format[i];
        if (verb2 === undefined) { out += '%!(NOVERB)'; break; }
        out += ai < args.length ? formatOne(args[ai++], verb2, flags, width, prec) : `%!${verb2}(MISSING)`;
        i++;
        continue;
      }
      if (ai < args.length) out += formatOne(args[ai++], verb, flags, width, prec);
      else out += `%!${verb}(MISSING)`;
    }
    if (ai < args.length) {
      out += '%!(EXTRA ' + args.slice(ai).map((a) => `${a.name}=${a.kind === 'float' ? fmtGshort(a.v) : a.kind === 'int' || a.kind === 'big' ? a.v.toString() : a.v}`).join(', ') + ')';
    }
    return out;
  },
});
