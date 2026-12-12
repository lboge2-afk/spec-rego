// L083-cidr-matches: net.cidr_contains_matches (OPA v1.23.0 topdown/cidr). Each operand is a
// string (itself), an array (elements addressed by index), a set (elements addressed by their
// own value) or an object (elements addressed by key). A non-string element is a
// [cidr-or-ip, meta] pair. The result is the set of [cidr-element, ip-element] pairs whose cidr
// contains the ip; an element that is neither a string nor a non-empty array is an operand
// error; a string that does not parse is a builtin error.
import { defineBuiltin } from '../core/registry.js';
import { operandOf, builtinError } from '../core/operands.js';
import { arrayOf, isObject, isSet, isString, setOf, typeName } from '../core/value.js';
import { num } from '../core/number.js';
import { parseCIDR, parseIP } from './cidr.js';

function maskOf(bits, prefix) {
  return ((1n << BigInt(bits)) - 1n) ^ (prefix === 0 ? (1n << BigInt(bits)) - 1n : (1n << BigInt(bits - prefix)) - 1n);
}

// An ip element may be a bare address or a prefix (its network address is the address, probed
// against OPA: `["10.0.0.0/8"]` as the ip side matches `10.0.0.0/8`).
function ipOf(name, pos, s) {
  const ip = parseIP(s);
  if (ip) return { fam: ip.fam, network: ip.v, prefix: ip.bits, bits: ip.bits };
  const c = parseCIDR(s);
  if (!c) throw builtinError(name, `not a valid textual representation of an IP address or CIDR: ${s}`);
  return c;
}

function contains(cidr, ip) {
  if (cidr.fam !== ip.fam) return false;
  if (ip.prefix < cidr.prefix) return false;
  return (ip.network & maskOf(cidr.bits, cidr.prefix)) === cidr.network;
}

// Yields [address, meta] of every element of a collection operand; a string operand is itself.
function* elements(name, pos, operand) {
  if (isString(operand)) return void (yield [operand, operand]);
  if (Array.isArray(operand)) {
    for (let i = 0; i < operand.length; i++) yield [operand[i], num(String(i))];
    return;
  }
  if (isSet(operand)) {
    for (const el of operand.values()) yield [el, el];
    return;
  }
  if (isObject(operand)) {
    for (const [k, v] of operand.entries()) yield [v, k];
    return;
  }
  throw builtinError(name, `operand ${pos} must be string, array, set or object but got ${typeName(operand)}`);
}

// One element: a string, or a non-empty array whose first item is the address text. The
// matched element for the output is `meta` (the string itself, the index, the set element —
// pair arrays stay whole — or the object key, per the operand's kind).
function* addressOf(name, pos, el, meta) {
  if (isString(el)) return void (yield [el, meta]);
  if (Array.isArray(el)) {
    if (el.length === 0) throw builtinError(name, `operand ${pos}: element must be string or non-empty array`);
    if (!isString(el[0])) throw builtinError(name, `operand ${pos} must be string but got ${typeName(el[0])}`);
    yield [el[0], meta];
    return;
  }
  throw builtinError(name, `operand ${pos}: element must be string or non-empty array`);
}

defineBuiltin('net.cidr_contains_matches', {
  fn: (vals) => {
    const name = 'net.cidr_contains_matches';
    const out = [];
    for (const [cEl, cOut] of elements(name, 1, vals[0])) {
      let cidr;
      for (const [text] of addressOf(name, 1, cEl, cOut)) {
        const c = parseCIDR(text);
        if (!c) throw builtinError(name, `invalid CIDR address: ${text}`);
        cidr = c;
        for (const [iEl, iOut] of elements(name, 2, vals[1])) {
          for (const [text2, out2] of addressOf(name, 2, iEl, iOut)) {
            if (contains(cidr, ipOf(name, 2, text2))) out.push(arrayOf([cOut, out2]));
          }
        }
      }
    }
    return setOf(out);
  },
});

