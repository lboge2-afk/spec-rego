// L081-semver: semver.is_valid, semver.compare — official SemVer 2.0.0 rules (OPA v1.23.0 topdown/semver.go).
import { defineBuiltin } from '../core/registry.js';
import { operandOf, builtinError } from '../core/operands.js';
import { num } from '../core/number.js';
import { isString } from '../core/value.js';

const STR = 'string';

// OPA's SemVer regex (regex/semver, the official one with an optional leading `v`).
const SEMVER = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;

function parse(s) {
  const m = SEMVER.exec(s);
  if (!m) return null;
  const major = parseInt(m[1], 10), minor = parseInt(m[2], 10), patch = parseInt(m[3], 10);
  const pre = m[4] ? m[4].split('.') : [];
  // Each pre-release identifier: numeric without leading zeros, or alphanumeric with a non-digit.
  for (const id of pre) {
    if (/^\d+$/.test(id) ? !/^(0|[1-9]\d*)$/.test(id) : !/[a-zA-Z]/.test(id)) return null;
  }
  return { major, minor, patch, pre, build: m[5] ?? null };
}

function cmpInt(a, b) { return a < b ? -1 : a > b ? 1 : 0; }

function isNumeric(x) { return /^\d+$/.test(x); }

function comparePre(a, b) {
  if (a.length === 0 && b.length === 0) return 0;
  if (a.length === 0) return -1; // release > pre-release
  if (b.length === 0) return 1;
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const x = a[i], y = b[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    if (x === y) continue;
    const xn = isNumeric(x), yn = isNumeric(y);
    if (xn && yn) return cmpInt(parseInt(x, 10), parseInt(y, 10));
    if (xn) return -1; // numeric < alphanumeric
    if (yn) return 1;
    return x < y ? -1 : x > y ? 1 : 0;
  }
  return 0;
}

defineBuiltin('semver.is_valid', {
  fn: (vals) => {
    if (!isString(vals[0])) return false;
    return parse(vals[0]) !== null;
  },
});

defineBuiltin('semver.compare', {
  fn: (vals) => {
    const a = operandOf('semver.compare', 1, vals[0], STR);
    const b = operandOf('semver.compare', 2, vals[1], STR);
    const va = parse(a);
    if (!va) throw builtinError('semver.compare', `operand 1: string "${a}" is not a valid SemVer`);
    const vb = parse(b);
    if (!vb) throw builtinError('semver.compare', `operand 2: string "${b}" is not a valid SemVer`);
    let c = cmpInt(va.major, vb.major);
    if (c === 0) c = cmpInt(va.minor, vb.minor);
    if (c === 0) c = cmpInt(va.patch, vb.patch);
    if (c === 0) c = comparePre(va.pre, vb.pre);
    return num(c);
  },
});
