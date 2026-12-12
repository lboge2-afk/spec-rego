// L082-cidr: net.cidr_is_valid, net.cidr_contains, net.cidr_intersects — Go net.ParseCIDR semantics
// (OPA v1.23.0 topdown/cidr). Addresses are BigInts with a family ('v4'|'v6').
import { defineBuiltin } from '../core/registry.js';
import { operandOf, builtinError } from '../core/operands.js';

const STR = 'string';

export function parseIP(s) {
  // IPv4: dotted quad
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(s) && !/\b0\d/.test(s.replace(/0\d/g, (m) => (m === '00' ? m : 'X')))) {
    const parts = s.split('.');
    if (parts.every((p) => /^\d{1,3}$/.test(p) && parseInt(p, 10) <= 255 && (p.length === 1 || p[0] !== '0'))) {
      let v = 0n;
      for (const p of parts) v = (v << 8n) | BigInt(parseInt(p, 10));
      return { fam: 'v4', v, bits: 32 };
    }
  }
  // IPv6
  const m6 = /^([0-9A-Fa-f:.]+)$/.exec(s);
  if (!m6 || /^\d{1,3}(\.\d{1,3}){3}$/.test(s)) return null;
  if (!m6) return null;
  let rest = s;
  // optional trailing IPv4
  let tail = 0n, tailGroups = 0;
  const m4 = /(?:^|:)(\d{1,3}(\.\d{1,3}){3})$/.exec(rest);
  if (m4) {
    const p4 = parseIP(m4[1]);
    if (!p4 || p4.fam !== 'v4') return null;
    tail = p4.v;
    tailGroups = 2;
    rest = rest.slice(0, rest.length - m4[1].length);
    if (rest.endsWith(':') && !rest.endsWith('::')) rest = rest.slice(0, -1);
  }
  const doubleColon = rest.includes('::');
  if ((rest.match(/::/g) ?? []).length > 1) return null;
  if (rest.startsWith(':') && !doubleColon) return null;
  if (rest.endsWith(':') && !doubleColon) return null;
  const groupsStr = rest.split('::');
  if (groupsStr.length > 2) return null;
  const get = (t) => (t === '' ? [] : t.split(':'));
  let head = get(groupsStr[0]);
  let mid = groupsStr.length === 2 ? get(groupsStr[1]) : [];
  if (head.some((g) => !/^[0-9A-Fa-f]{1,4}$/.test(g))) return null;
  if (mid.some((g) => !/^[0-9A-Fa-f]{1,4}$/.test(g))) return null;
  const total = head.length + mid.length + tailGroups;
  if (total > 8) return null;
  let fill = 0;
  if (doubleColon) fill = 8 - head.length - mid.length - tailGroups;
  else if (total !== 8) return null;
  if (fill < 0) return null;
  const groups = [...head, ...Array(fill).fill('0'), ...mid];
  let v = tail;
  let shift = BigInt(tailGroups * 16);
  for (let i = groups.length - 1; i >= 0; i--) {
    v |= BigInt(parseInt(groups[i], 16)) << shift;
    shift += 16n;
  }
  return { fam: 'v6', v, bits: 128 };
}

// Go net.ParseCIDR: `addr/prefix`; the network address keeps host bits (they are masked).
export function parseCIDR(s) {
  const i = s.lastIndexOf('/');
  if (i === -1) return null;
  const addr = s.slice(0, i);
  const pfx = s.slice(i + 1);
  if (!/^\d{1,3}$/.test(pfx)) return null;
  const ip = parseIP(addr);
  if (!ip) return null;
  const p = parseInt(pfx, 10);
  if (p < 0 || p > ip.bits) return null;
  const mask = ip.bits === p ? ~0n & ((1n << BigInt(ip.bits)) - 1n)
    : (((1n << BigInt(ip.bits)) - 1n) ^ ((1n << BigInt(ip.bits - p)) - 1n));
  const network = ip.v & mask;
  return { fam: ip.fam, v: ip.v, network, prefix: p, bits: ip.bits };
}

function mustCIDR(name, pos, s, allowBareIP) {
  operandOf(name, pos, s, STR);
  if (allowBareIP) {
    const ip = parseIP(s);
    if (ip) return { fam: ip.fam, network: ip.v, prefix: ip.bits, bits: ip.bits };
  }
  const c = parseCIDR(s);
  if (!c) throw builtinError(name, `not a valid textual representation of an IP address or CIDR: ${s}`);
  return c;
}

function cidrError(name, s) {
  throw builtinError(name, `invalid CIDR address: ${s}`);
}

defineBuiltin('net.cidr_is_valid', {
  fn: (vals) => {
    const s = operandOf('net.cidr_is_valid', 1, vals[0], STR);
    return parseCIDR(s) !== null;
  },
});

defineBuiltin('net.cidr_contains', {
  fn: (vals) => {
    const cidr = operandOf('net.cidr_contains', 1, vals[0], STR);
    const c = parseCIDR(cidr);
    if (!c) cidrError('net.cidr_contains', cidr);
    const x = mustCIDR('net.cidr_contains', 2, operandOf('net.cidr_contains', 2, vals[1], STR), true);
    if (c.fam !== x.fam) return false;
    if (x.prefix < c.prefix) return false;
    const maskC = (((1n << BigInt(c.bits)) - 1n) ^ ((1n << BigInt(c.bits - c.prefix)) - 1n));
    return ((x.network & maskC) === c.network);
  },
});

defineBuiltin('net.cidr_intersects', {
  fn: (vals) => {
    const a = operandOf('net.cidr_intersects', 1, vals[0], STR);
    const ca = parseCIDR(a);
    if (!ca) cidrError('net.cidr_intersects', a);
    const b = operandOf('net.cidr_intersects', 2, vals[1], STR);
    const cb = parseCIDR(b);
    if (!cb) cidrError('net.cidr_intersects', b);
    if (ca.fam !== cb.fam) return false;
    const bits = ca.bits;
    const mask = (p) => ((1n << BigInt(bits)) - 1n) ^ (p === 0 ? (1n << BigInt(bits)) - 1n : (1n << BigInt(bits - p)) - 1n);
    const maskA = mask(ca.prefix), maskB = mask(cb.prefix);
    const na = ca.v & maskA, nb = cb.v & maskB;
    if (ca.prefix <= cb.prefix) return (nb & maskA) === na;
    return (na & maskB) === nb;
  },
});

export function parseCIDRRego() { /* reserved */ }
