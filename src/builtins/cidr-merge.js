// L085-cidr-merge: net.cidr_merge (OPA v1.23.0 topdown/cidr). An array or set of CIDR strings;
// the result is the minimal set of CIDRs covering them all. A bare IPv4 address is merged at
// its historic classful prefix (/8, /16 or /24 by the first octet — probed against OPA);
// a bare IPv6 address is an error ("IPv6 invalid: needs prefix length"). An IPv4-mapped IPv6
// prefix (::ffff:0:0/96 or longer) merges as IPv4 with the prefix shifted by 96.
import { defineBuiltin } from '../core/registry.js';
import { operandOf, builtinError } from '../core/operands.js';
import { isSet, setOf } from '../core/value.js';
import { parseCIDR, parseIP } from './cidr.js';

const STR = 'string';

function maskOf(bits, prefix) {
  return ((1n << BigInt(bits)) - 1n) ^ (prefix === 0 ? (1n << BigInt(bits)) - 1n : (1n << BigInt(bits - prefix)) - 1n);
}

// Go net.IPNet.String(): v4 dotted quad, v6 compressed lower-case.
function formatNet(fam, v, prefix) {
  if (fam === 'v4') return `${(v >> 24n) & 255n}.${(v >> 16n) & 255n}.${(v >> 8n) & 255n}.${v & 255n}/${prefix}`;
  const groups = [];
  for (let i = 0; i < 8; i++) groups.push(((v >> BigInt((7 - i) * 16)) & 65535n).toString(16));
  let best = -1, bestLen = 1, run = -1, runLen = 0;
  for (let i = 0; i < 8; i++) {
    if (groups[i] === '0') { if (run < 0) run = i; runLen++; }
    else { if (runLen > bestLen) { best = run; bestLen = runLen; } run = -1; runLen = 0; }
  }
  if (runLen > bestLen) { best = run; bestLen = runLen; }
  if (best < 0) return `${groups.join(':')}/${prefix}`;
  return `${groups.slice(0, best).join(':')}::${groups.slice(best + bestLen).join(':')}/${prefix}`;
}

// One element -> {fam, network, prefix, bits}, with the v4-mapped and classful rules above.
function parseElement(name, s) {
  const c = parseCIDR(s);
  if (c) {
    if (c.fam === 'v6' && c.prefix >= 96 && c.network >> 32n === 0xffffn) {
      return { fam: 'v4', network: c.network & 0xffffffffn, prefix: c.prefix - 96, bits: 32 };
    }
    return c;
  }
  const ip = parseIP(s);
  if (ip && ip.fam === 'v4') {
    const first = Number((ip.v >> 24n) & 255n);
    const prefix = first < 128 ? 8 : first < 192 ? 16 : 24;
    return { fam: 'v4', network: ip.v & maskOf(32, prefix), prefix, bits: 32 };
  }
  if (ip) throw builtinError(name, 'IPv6 invalid: needs prefix length');
  throw builtinError(name, `invalid CIDR address: ${s}`);
}

defineBuiltin('net.cidr_merge', {
  fn: (vals) => {
    const name = 'net.cidr_merge';
    const raw = operandOf(name, 1, vals[0], 'array', 'set');
    const nets = [];
    for (const s of raw) {
      operandOf(name, 1, s, STR);
      nets.push(parseElement(name, s));
    }
    // Minimal cover: sort by network then prefix ascending, drop nets already covered, then
    // merge sibling pairs (same prefix, adjacent halves) to a fixpoint.
    nets.sort((a, b) =>
      (a.fam === b.fam ? 0 : a.fam < b.fam ? -1 : 1) || (a.network === b.network ? a.prefix - b.prefix : a.network < b.network ? -1 : 1));
    let merged = [];
    for (const n of nets) {
      const last = merged[merged.length - 1];
      if (last && last.fam === n.fam && last.prefix <= n.prefix && (n.network & maskOf(n.bits, last.prefix)) === last.network) continue;
      merged.push(n);
    }
    for (let changed = true; changed;) {
      changed = false;
      const next = [];
      for (let i = 0; i < merged.length; i++) {
        const a = merged[i], b = merged[i + 1];
        if (b && a.fam === b.fam && a.prefix === b.prefix && a.prefix > 0
          && (a.network ^ b.network) === (1n << BigInt(a.bits - a.prefix))
          && (a.network & maskOf(a.bits, a.prefix - 1)) === (b.network & maskOf(a.bits, a.prefix - 1))) {
          next.push({ fam: a.fam, network: a.network & maskOf(a.bits, a.prefix - 1), prefix: a.prefix - 1, bits: a.bits });
          i++;
          changed = true;
        } else next.push(a);
      }
      merged = next;
    }
    return setOf(merged.map((n) => formatNet(n.fam, n.network, n.prefix)));
  },
});
