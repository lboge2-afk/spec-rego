// L084-cidr-expand: net.cidr_expand (OPA v1.23.0 topdown/cidr). The set of every address of
// the masked network: "192.168.1.1/30" -> {192.168.1.0 .. 192.168.1.3}. An IPv4-mapped IPv6
// prefix (::ffff:0:0/96 or longer) expands as IPv4. A bare address is not a CIDR.
import { defineBuiltin } from '../core/registry.js';
import { operandOf, builtinError } from '../core/operands.js';
import { setOf } from '../core/value.js';
import { parseCIDR } from './cidr.js';

// Go net.IP.String(): v4 dotted quad; v6 lower-case hex groups with the longest run of zero
// groups (length > 1) compressed to `::`.
function formatIP(fam, v) {
  if (fam === 'v4') return `${(v >> 24n) & 255n}.${(v >> 16n) & 255n}.${(v >> 8n) & 255n}.${v & 255n}`;
  const groups = [];
  for (let i = 0; i < 8; i++) groups.push(((v >> BigInt((7 - i) * 16)) & 65535n).toString(16));
  let best = -1, bestLen = 1, run = -1, runLen = 0;
  for (let i = 0; i < 8; i++) {
    if (groups[i] === '0') { if (run < 0) run = i; runLen++; }
    else { if (runLen > bestLen) { best = run; bestLen = runLen; } run = -1; runLen = 0; }
  }
  if (runLen > bestLen) { best = run; bestLen = runLen; }
  if (best < 0) return groups.join(':');
  const head = groups.slice(0, best).join(':');
  const tail = groups.slice(best + bestLen).join(':');
  return `${head}::${tail}`;
}

defineBuiltin('net.cidr_expand', {
  fn: (vals) => {
    const name = 'net.cidr_expand';
    const s = operandOf(name, 1, vals[0], 'string');
    let c = parseCIDR(s);
    if (c) {
      // IPv4-mapped IPv6 (::ffff:0:0/96 or a longer prefix inside it) expands as IPv4.
      if (c.fam === 'v6' && c.prefix >= 96 && c.network >> 32n === 0xffffn) {
        c = { fam: 'v4', network: c.network & 0xffffffffn, prefix: c.prefix - 96, bits: 32 };
      }
      const host = BigInt(c.bits - c.prefix);
      if (host > 32n) throw builtinError(name, `too many IP addresses to expand: ${s}`);
      const ips = [];
      for (let i = 0n; i < 1n << host; i++) ips.push(formatIP(c.fam, c.network | i));
      return setOf(ips);
    }
    throw builtinError(name, `invalid CIDR address: ${s}`);
  },
});
