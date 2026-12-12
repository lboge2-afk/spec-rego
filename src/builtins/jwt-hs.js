// L089-jwt-hs: io.jwt.verify_hs256, .verify_hs384, .verify_hs512 — OPA v1.23.0 (probed): the
// structural checks (period separators / 3 sections) FAIL the call with the decode wording; every
// other failure — undecodable header, non-object header, a JWE ("enc") header, a missing or
// mismatched alg, an undecodable signature — is just `false`. `true` only when the header's alg
// is exactly HS256/HS384/HS512 and HMAC-<sha>(secret, "<header>.<payload>") equals the signature
// bytes. HMAC via L087's pure-JS hmac(). No Date, no Intl, no node: imports.

import { defineBuiltin } from '../core/registry.js';
import { regoError, CODES } from '../core/errors.js';
import { hmac } from './hmac.js';
import { decodeSection, jwtBuiltinError, jwtJsonOf } from './jwt-decode.js';

const LEAF = 'L089-jwt-hs';

const HMAC_NAME = { 'io.jwt.verify_hs256': 'crypto.hmac.sha256', 'io.jwt.verify_hs384': 'sha384', 'io.jwt.verify_hs512': 'crypto.hmac.sha512' };
const ALG = { 'io.jwt.verify_hs256': 'HS256', 'io.jwt.verify_hs384': 'HS384', 'io.jwt.verify_hs512': 'HS512' };

const utf8Bytes = (s) => [...new TextEncoder().encode(s)];

// SHA-384 (SHA-512 core with the SHA-384 IV, 48-byte output) — L087's hmac() has no sha384.
const K384 = [
  0x428a2f98d728ae22n, 0x7137449123ef65cdn, 0xb5c0fbcfec4d3b2fn, 0xe9b5dba58189dbbcn,
  0x3956c25bf348b538n, 0x59f111f1b605d019n, 0x923f82a4af194f9bn, 0xab1c5ed5da6d8118n,
  0xd807aa98a3030242n, 0x12835b0145706fben, 0x243185be4ee4b28cn, 0x550c7dc3d5ffb4e2n,
  0x72be5d74f27b896fn, 0x80deb1fe3b1696b1n, 0x9bdc06a725c71235n, 0xc19bf174cf692694n,
  0xe49b69c19ef14ad2n, 0xefbe4786384f25e3n, 0x0fc19dc68b8cd5b5n, 0x240ca1cc77ac9c65n,
  0x2de92c6f592b0275n, 0x4a7484aa6ea6e483n, 0x5cb0a9dcbd41fbd4n, 0x76f988da831153b5n,
  0x983e5152ee66dfabn, 0xa831c66d2db43210n, 0xb00327c898fb213fn, 0xbf597fc7beef0ee4n,
  0xc6e00bf33da88fc2n, 0xd5a79147930aa725n, 0x06ca6351e003826fn, 0x142929670a0e6e70n,
  0x27b70a8546d22ffcn, 0x2e1b21385c26c926n, 0x4d2c6dfc5ac42aedn, 0x53380d139d95b3dfn,
  0x650a73548baf63den, 0x766a0abb3c77b2a8n, 0x81c2c92e47edaee6n, 0x92722c851482353bn,
  0xa2bfe8a14cf10364n, 0xa81a664bbc423001n, 0xc24b8b70d0f89791n, 0xc76c51a30654be30n,
  0xd192e819d6ef5218n, 0xd69906245565a910n, 0xf40e35855771202an, 0x106aa07032bbd1b8n,
  0x19a4c116b8d2d0c8n, 0x1e376c085141ab53n, 0x2748774cdf8eeb99n, 0x34b0bcb5e19b48a8n,
  0x391c0cb3c5c95a63n, 0x4ed8aa4ae3418acbn, 0x5b9cca4f7763e373n, 0x682e6ff3d6b2b8a3n,
  0x748f82ee5defb2fcn, 0x78a5636f43172f60n, 0x84c87814a1f0ab72n, 0x8cc702081a6439ecn,
  0x90befffa23631e28n, 0xa4506cebde82bde9n, 0xbef9a3f7b2c67915n, 0xc67178f2e372532bn,
  0xca273eceea26619cn, 0xd186b8c721c0c207n, 0xeada7dd6cde0eb1en, 0xf57d4f7fee6ed178n,
  0x06f067aa72176fban, 0x0a637dc5a2c898a6n, 0x113f9804bef90daen, 0x1b710b35131c471bn,
  0x28db77f523047d84n, 0x32caab7b40c72493n, 0x3c9ebe0a15c9bebcn, 0x431d67c49c100d4cn,
  0x4cc5d4becb3e42b6n, 0x597f299cfc657e2an, 0x5fcb6fab3ad6faecn, 0x6c44198c4a475817n,
];
const IV384 = [
  0xcbbb9d5dc1059ed8n, 0x629a292a367cd507n, 0x9159015a3070dd17n, 0x152fecd8f70e5939n,
  0x67332667ffc00b31n, 0x8eb44a8768581511n, 0xdb0c2e0d64f98fa7n, 0x47b5481dbefa4fa4n,
];

function sha384(bytes) {
  const H = [...IV384];
  const l = bytes.length * 8;
  const padded = [...bytes, 0x80];
  while (padded.length % 128 !== 112) padded.push(0);
  for (let i = 7; i >= 0; i--) padded.push(0); // SHA-384 uses a 128-bit length field
  for (let i = 7; i >= 0; i--) padded.push(Number((BigInt(l) >> BigInt(i * 8)) & 0xffn));
  for (let off = 0; off < padded.length; off += 128) {
    const w = [];
    for (let i = 0; i < 16; i++) {
      let x = 0n;
      for (let j = 0; j < 8; j++) x = (x << 8n) | BigInt(padded[off + i * 8 + j]);
      w.push(x);
    }
    for (let i = 16; i < 80; i++) {
      const s0 = ((w[i - 15] >> 1n) | (w[i - 15] << 63n)) ^ ((w[i - 15] >> 8n) | (w[i - 15] << 56n)) ^ (w[i - 15] >> 7n);
      const s1 = ((w[i - 2] >> 19n) | (w[i - 2] << 45n)) ^ ((w[i - 2] >> 61n) | (w[i - 2] << 3n)) ^ (w[i - 2] >> 6n);
      w.push((w[i - 16] + s0 + w[i - 7] + s1) & 0xffffffffffffffffn);
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 80; i++) {
      const S1 = ((e >> 14n) | (e << 50n)) ^ ((e >> 18n) | (e << 46n)) ^ ((e >> 41n) | (e << 23n));
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + K384[i] + w[i]) & 0xffffffffffffffffn;
      const S0 = ((a >> 28n) | (a << 36n)) ^ ((a >> 34n) | (a << 30n)) ^ ((a >> 39n) | (a << 25n));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) & 0xffffffffffffffffn;
      h = g; g = f; f = e;
      e = (d + t1) & 0xffffffffffffffffn;
      d = c; c = b; b = a;
      a = (t1 + t2) & 0xffffffffffffffffn;
    }
    const NH = [a, b, c, d, e, f, g, h];
    for (let i = 0; i < 8; i++) H[i] = (H[i] + NH[i]) & 0xffffffffffffffffn;
  }
  const out = [];
  for (let i = 0; i < 6; i++) {
    const v = H[i];
    for (let j = 7; j >= 0; j--) out.push(Number((v >> BigInt(j * 8)) & 0xffn));
  }
  return out;
}

function hmacSha384(key, message) {
  let k = utf8Bytes(key);
  if (k.length > 128) k = sha384(k);
  while (k.length < 128) k.push(0);
  const m = utf8Bytes(message);
  const inner = sha384(k.map((b) => b ^ 0x36).concat(m));
  return sha384(k.map((b) => b ^ 0x5c).concat(inner));
}

for (const name of Object.keys(HMAC_NAME)) {
  defineBuiltin(name, {
    fn: (vals) => {
      const token = vals[0];
      const secret = vals[1];
      if (typeof token !== 'string' || typeof secret !== 'string') {
        throw regoError(CODES.type, `${name}: invalid argument(s)`);
      }
      if (!token.includes('.')) throw jwtBuiltinError(`encoded JWT had no period separators`, name);
      const parts = token.split('.');
      if (parts.length !== 3) throw jwtBuiltinError(`encoded JWT must have 3 sections, found ${parts.length}`, name);
      try {
        // Any deeper failure is simply a `false` verdict.
        const headerBytes = decodeSection(parts[0], 'JWT header', name);
        const header = jwtJsonOf(new TextDecoder().decode(headerBytes), 'bad JWT header: ', name);
        if (header.has('enc')) return false;
        if (!header.has('alg') || typeof header.get('alg') !== 'string') return false;
        if (header.get('alg') !== ALG[name]) return false;
        const payloadBytes = decodeSection(parts[1], 'JWT payload', name);
        jwtJsonOf(new TextDecoder().decode(payloadBytes), null, name);
        const sig = decodeSection(parts[2], 'JWT signature', name);
        const expected = HMAC_NAME[name] === 'sha384' ? hmacSha384(secret, `${parts[0]}.${parts[1]}`) : hmac(HMAC_NAME[name], secret, `${parts[0]}.${parts[1]}`);
        if (expected.length !== sig.length) return false;
        let diff = 0;
        for (let i = 0; i < expected.length; i++) diff |= expected[i] ^ sig[i];
        return diff === 0;
      } catch (e) {
        if (e instanceof Error && e.message.startsWith('unsupported algorithm')) throw e;
        return false;
      }
    },
  });
}
