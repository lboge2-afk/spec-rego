// L080-units: units.parse and units.parse_bytes — semantics pinned against OPA v1.23.0 and
// cross-checked against upstream v1/topdown/parse_bytes.go and v1/topdown/parse_units.go:
// - both lower/remove quotes differently: parse_bytes lowercases the WHOLE string and strips ALL
//   '"' characters; parse keeps the unit's FIRST character (case-sensitive) and lowercases the
//   rest, also stripping all '"'.
// - spaces anywhere -> "spaces not allowed in resource strings" (undefined non-strict).
// - num/unit split is a char scan over [0-9.eE] plus a leading sign; an exponent with more than
//   6 digits -> "exponent too large". num == "" -> "no byte amount provided"/"no amount provided".
// - magnitude range check (OPA ast.NumberInRange, probed): |value| in [2^-100000, 2^100000),
//   else "exponent too large" (1e30102 ok / 1e30103 fails; 1e-30103 ok / 1e-30104 fails).
// - parse_bytes: numFloat = big.Float prec 64 (SetString default), multiplied by the unit factor,
//   then .Int() truncates toward zero (probed: 0.7KiB = 716, 0.9KiB = 921; 1e30000 shows the
//   64-bit rounding tail digits). Unit table m = MEGA; bare b/B NOT a unit.
// - parse: exact big.Rat; unit m = MILLI via the float64 0.001 (SetFloat64) exactly; integer
//   results print as integers, others as FloatString(10) (10 decimal places).
// - strict wordings are the probed, doubled-name forms:
//   units.parse: units.parse: no amount provided | unit <normalized> not recognized | could not parse amount to a number | exponent too large
//   units.parse_bytes: units.parse_bytes: no byte amount provided | byte unit <lower> not recognized | could not parse byte amount to a number | exponent too large

import { defineBuiltin } from '../core/registry.js';
import { regoError, CODES } from '../core/errors.js';
import { num } from '../core/number.js';

const raw0 = (vals) => typeof vals[0] === 'string' ? vals[0] : '';
const exp10 = (n) => 10n ** n;

// Unit factors: [decimal exponent, binary exponent for the 2^k binary units] (ki..ei use 2^10k).
const BYTE_UNITS = { k: [3, 0], kb: [3, 0], ki: [0, 10], kib: [0, 10], m: [6, 0], mb: [6, 0], mi: [0, 20], mib: [0, 20], g: [9, 0], gb: [9, 0], gi: [0, 30], gib: [0, 30], t: [12, 0], tb: [12, 0], ti: [0, 40], tib: [0, 40], p: [15, 0], pb: [15, 0], pi: [0, 50], pib: [0, 50], e: [18, 0], eb: [18, 0], ei: [0, 60], eib: [0, 60] };
const PARSE_UNITS = { k: [3, 0], K: [3, 0], ki: [0, 10], Ki: [0, 10], m: [-3, 0], M: [6, 0], mi: [0, 20], Mi: [0, 20], g: [9, 0], G: [9, 0], gi: [0, 30], Gi: [0, 30], t: [12, 0], T: [12, 0], ti: [0, 40], Ti: [0, 40], p: [15, 0], P: [15, 0], pi: [0, 50], Pi: [0, 50], e: [18, 0], E: [18, 0], ei: [0, 60], Ei: [0, 60] };

// The exact rational value of the float64 nearest 0.001 (OPA: x.SetFloat64(siMilli)), as n/den.
const MILLI = (() => {
  const f = new Float64Array(1);
  f[0] = 0.001;
  const bits = new BigUint64Array(f.buffer)[0];
  const mant = (bits & ((1n << 52n) - 1n)) | (1n << 52n);
  const exp = Number((bits >> 52n) & 0x7ffn) - 1023 - 52;
  return exp >= 0 ? { n: mant << BigInt(exp), den: 1n } : { n: mant, den: 1n << BigInt(-exp) };
})();

// big.Float.SetRat rounding: nearest (even) at `prec` significand bits; returns [m, k] = m x 2^k.
function bfRound(n, den, prec) {
  const cmp2 = (a, s, b) => s >= 0n ? (a << s) - b : a - (b << -s); // a*2^s vs b
  let e2 = BigInt(n.toString(2).length - den.toString(2).length);
  while (cmp2(den, e2, n) > 0n) e2--;
  while (cmp2(den, e2 + 1n, n) <= 0n) e2++;
  const sh = BigInt(prec) - 1n - e2;
  let m;
  if (sh >= 0n) {
    const N = n << sh;
    m = N / den;
    const r = N % den, half = den >> 1n;
    if (r > half || (r === half && den % 2n === 0n && m % 2n === 1n)) m++;
  } else {
    const D = den << -sh;
    m = n / D;
    const r = n % D, half = D >> 1n;
    if (r > half || (r === half && D % 2n === 0n && m % 2n === 1n)) m++;
  }
  return [m, e2 - (BigInt(prec) - 1n)];
}

// OPA ast.NumberInRange: big.Float(prec 64).MantExp() must satisfy -1e5 <= exp <= 1e5, i.e.
// 2^-100001 <= |value| < 2^100000 (probed: 1e30102 ok / 1e30103 fails; 1e-30103 ok / 1e-30104 fails).
function inRange(digits, decExp) {
  const BIG = 1n << 100000n;
  if (decExp >= 0n) return digits * exp10(decExp) < BIG;
  return digits * (BIG << 1n) >= exp10(-decExp); // digits/10^(-decExp) >= 2^-100001
}

// Char scan: [0-9.eE] plus a leading sign; exponent digit runs longer than 6 -> error.
function extractNumAndUnit(s) {
  let i = 0;
  const isDigit = (c) => c >= '0' && c <= '9';
  if (i < s.length && (s[i] === '+' || s[i] === '-')) i++;
  while (i < s.length) {
    const c = s[i];
    if (isDigit(c) || c === '.') { i++; continue; }
    if (c === 'e' || c === 'E') {
      let j = i + 1;
      if (j < s.length && (s[j] === '+' || s[j] === '-')) j++;
      const start = j;
      while (j < s.length && isDigit(s[j])) j++;
      if (j - start > 6) return { err: true };
      if (j === start) break; // no exponent digits: 'e' starts the unit ("10e" -> 10 exabytes)
      i = j;
      continue;
    }
    break;
  }
  return { num: s.slice(0, i), unit: s.slice(i) };
}

function parseInput(raw, bytes, bctx) {
  const strict = bctx?.ctx?.strict === true;
  const name = bytes ? 'units.parse_bytes' : 'units.parse';
  const fail = (msg) => { if (strict) throw regoError(CODES.evalBuiltin, `${name}: ${name}: ${msg}`); return undefined; };
  const noAmount = () => fail(bytes ? 'no byte amount provided' : 'no amount provided');
  const badNumber = () => fail(bytes ? 'could not parse byte amount to a number' : 'could not parse amount to a number');
  const inner = bytes ? raw.toLowerCase() : raw;
  const s = inner.replaceAll('"', '');
  if (s.includes(' ')) return fail('spaces not allowed in resource strings');
  const { num: numStr, unit, err } = extractNumAndUnit(s);
  if (err) return fail('exponent too large');
  if (numStr === '') return noAmount();
  // Magnitude range check (on the amount, before unit lookup).
  const fm = /^([+-])?([0-9]*)(?:\.([0-9]*))?(?:[eE]([+-]?[0-9]+))?$/.exec(numStr);
  let decExp;
  let digits = '';
  if (fm === null) decExp = 0n;
  else {
    const fracSig = (fm[3] ?? '').replace(/0+$/, '');
    decExp = BigInt(fm[4] ?? '0') - BigInt(fracSig.length);
    digits = (fm[2] + fracSig).replace(/^0+$/, '') || '0';
    if (!inRange(BigInt(digits), decExp)) return fail('exponent too large');
  }
  let key = unit;
  if (!bytes && unit.length > 1) key = unit[0] + unit.slice(1).toLowerCase();
  const table = bytes ? BYTE_UNITS : PARSE_UNITS;
  const pow = key === '' ? [0, 0] : table[key];
  if (pow === undefined) return fail(`${bytes ? 'byte unit' : 'unit'} ${key} not recognized`);
  if (fm === null || !/^([+-])?([0-9]*)(?:\.([0-9]*))?(?:[eE]([+-]?[0-9]+))?$/.test(numStr) || fm[2] + (fm[3] ?? '') === '') {
    // big.Float/big.Rat SetString would fail (e.g. "1e2e3", "0.0.0", "+").
    if (fm === null || fm[2] + (fm[3] ?? '') === '') return badNumber();
  }
  const sign = fm[1] === '-' ? -1 : 1;
  const magDigits = fm[2] + (fm[3] ?? '').replace(/0+$/, '');
  const m = digits === '' ? '0' : magDigits.replace(/^0+$/, '');
  if (m === '') return num(0n);
  const isMilli = !bytes && key === 'm';
  const dExp = BigInt(fm[4] ?? '0') - BigInt((fm[3] ?? '').replace(/0+$/, '').length) + (isMilli ? 0n : BigInt(pow[0]));
  // Unit factor: 1 for decimal units (their 10^p is already folded into dExp), 2^p for binary ones.
  const factor = pow[1] > 0 ? 1n << BigInt(pow[1]) : 1n;
  if (bytes) {
    // big.Float prec 64 (single rounding of the exact product; the intermediate SetString
    // rounding differs only on knife-edge ties), then .Int() truncates toward zero.
    const N = BigInt(m) * (dExp >= 0n ? exp10(dExp) * factor : factor);
    const D = dExp >= 0n ? 1n : exp10(-dExp);
    const [mm, k] = bfRound(N, D, 64);
    const out = k >= 0n ? mm << BigInt(k) : mm >> BigInt(-k);
    return num((sign < 0 ? -out : out).toString());
  }
  // Exact rational, milli via the float64 0.001 exactly.
  let n = BigInt(m) * (dExp >= 0n ? exp10(dExp) : 1n) * factor;
  let den = dExp >= 0n ? 1n : exp10(-dExp);
  if (key === 'm') { n *= MILLI.n; den *= MILLI.den; }
  const g = (a, b) => b === 0n ? a : g(b, a % b);
  const d = g(n, den);
  n /= d; den /= d;
  if (den === 1n) return num((sign < 0 ? -n : n).toString());
  // FloatString(10): 10 digits after the point, rounded to nearest.
  const scaled = n * exp10(10n);
  let q = scaled / den;
  const r = scaled % den;
  if (2n * r >= den) q++;
  const frac = (q % exp10(10n)).toString().padStart(10, '0');
  const int = q / exp10(10n);
  const text = `${int}.${frac}`;
  return num(sign < 0 ? '-' + text : text);
}

defineBuiltin('units.parse_bytes', { fn: (vals, bctx) => parseInput(raw0(vals), true, bctx) });
defineBuiltin('units.parse', { fn: (vals, bctx) => parseInput(raw0(vals), false, bctx) });
