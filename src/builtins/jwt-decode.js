// L088-jwt-decode: io.jwt.decode — [header, payload, signature-as-hex], OPA v1.23.0 semantics
// (probed; OPA runs Go's base64.RawURLEncoding and its own jwsbb decoders):
//   split on '.': none -> "encoded JWT had no period separators"; != 3 -> "encoded JWT must have
//   3 sections, found N"; non-string operand -> rego_type_error "invalid argument(s)".
//   base64url decode of each section: when the section's length % 4 is 1 the failure is
//   "illegal base64url string: <section>" (the jwsbb wording), otherwise Go's
//   "illegal base64 data at input byte <index of first invalid char>"; the section name prefixes:
//   "JWT header had invalid encoding: ...", "JWT payload had invalid encoding: ...",
//   "JWT signature had invalid encoding: ...".
//   header JSON invalid -> "bad JWT header: invalid JSON: <Go decoder wording>"; header not an
//   object -> "bad JWT header: decoded JSON type was not an Object"; a header with an "enc" key ->
//   "JWT is a JWE object, which is not supported" (checked before the payload). Payload JSON
//   invalid -> "invalid JSON: <Go wording>". Signature is returned hex-encoded.
// No Date, no Intl, no node: imports.

import { defineBuiltin } from '../core/registry.js';
import { regoError, CODES } from '../core/errors.js';
import { arrayOf, objectOf, typeName } from '../core/value.js';
import { parseJSON, JsonSyntaxError } from '../core/json.js';

const LEAF = 'L088-jwt-decode';
const NAME = 'io.jwt.decode';

const B64URL = /^[A-Za-z0-9\-_]*$/;

// Go base64.RawURLEncoding decode: bytes or an error {index} for the first invalid char.
function goDecode(s) {
  if (!B64URL.test(s)) return { err: s.search(/[^A-Za-z0-9\-_]/) };
  if (s.length % 4 === 1) return { err: s.length - 1 };
  const out = [];
  let acc = 0;
  let n = 0;
  for (const ch of s) {
    const v = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'.indexOf(ch);
    acc = (acc << 6) | v;
    n += 6;
    if (n >= 8) {
      n -= 8;
      out.push((acc >> n) & 0xff);
    }
  }
  return { bytes: Uint8Array.from(out) };
}

function decodeSection(s, part, name) {
  const bad = (m) => regoError(CODES.evalBuiltin, `${name ?? NAME}: ${part} had invalid encoding: ${m}`);
  if (s.length % 4 === 1 && !s.endsWith('=')) {
    // jwsbb's wording wins for a length % 4 == 1 string; otherwise Go's index wording
    throw bad(`illegal base64url string: ${s}`);
  }
  const d = goDecode(s);
  if (d.err !== undefined) throw bad(`illegal base64 data at input byte ${d.err}`);
  return d.bytes;
}

function builtin(message, name) {
  return regoError(CODES.evalBuiltin, `${name ?? NAME}: ${message}`);
}

// Go encoding/json's error text, best-effort, from our parseJSON failure point.
function goJsonWording(text, e) {
  const offset = e.offset;
  const trimmed = text.slice(0, offset).replace(/[ \t\n\r]+$/, '');
  if (trimmed.length < offset || offset >= text.length) return 'unexpected EOF';
  const ch = text[offset] ?? '';
  const q = `'${ch}'`;
  switch (e.what ?? '') {
    case 'a key': return `invalid character ${q} looking for beginning of object key string`;
    case "':'": return `invalid character ${q} after object key`;
    case "',' or ']'": return `invalid character ${q} after array element`;
    case "',' or '}'": return `invalid character ${q} after object key:value pair`;
    case 'a value': {
      // mid-literal context: n/t/f start true/false/null
      const lit = { n: ['null', 'u'], t: ['true', 'r'], f: ['false', 'a'] }[ch];
      if (lit) {
        const word = lit[0];
        const rest = text.slice(offset);
        let m = 1;
        while (m < word.length && rest[m] === word[m]) m++;
        if (m < word.length) return `invalid character '${rest[m] ?? ''}' in literal ${word} (expecting '${word[m]}')`;
      }
      return `invalid character ${q} looking for beginning of value`;
    }
    default: return `invalid character ${q} looking for beginning of value`;
  }
}

function jsonOf(text, badPrefix, badName) {
  let v;
  try {
    v = parseJSON(text);
  } catch (e) {
    if (e instanceof JsonSyntaxError) {
      if (badPrefix) throw builtin(`${badPrefix}invalid JSON: ${goJsonWording(text, e)}`, badPrefix && badName);
      throw builtin(`invalid JSON: ${goJsonWording(text, e)}`, badName);
    }
    throw e;
  }
  if (typeName(v) !== 'object') throw builtin(`${badPrefix ?? ''}decoded JSON type was not an Object`.trim(), badName);
  return v;
}

// OPA v1.23.0 semantics (probed + jwx internals): sections first, then header decode/JSON
// ("bad JWT header: " prefix), then a JWE check ("enc" key), then — when the header's
// cty is exactly "JWT" — the RAW payload text is itself a compact JWT and is decoded
// recursively (result = inner header/payload/hex); otherwise the payload JSON is parsed
// (errors prefix-less: "invalid JSON: ...", non-object: "decoded JSON type was not an
// Object"). Signature is returned hex-encoded.
defineBuiltin(NAME, {
  fn: (vals) => {
    const s = vals[0];
    if (typeof s !== 'string') throw regoError(CODES.type, `${NAME}: invalid argument(s)`);
    return decodeJWT(s);
  },
});

function decodeJWT(s, name) {
  if (!s.includes('.')) throw builtin('encoded JWT had no period separators');
  const parts = s.split('.');
  if (parts.length !== 3) throw builtin(`encoded JWT must have 3 sections, found ${parts.length}`);
  const headerBytes = decodeSection(parts[0], 'JWT header', name);
  const header = jsonOf(new TextDecoder().decode(headerBytes), 'bad JWT header: ', name);
  if (header.has('enc')) throw builtin('JWT is a JWE object, which is not supported', name);
  const payloadText = new TextDecoder().decode(decodeSection(parts[1], 'JWT payload', name));
  if (header.has('cty') && header.get('cty') === 'JWT') {
    // cty JWT: the payload is itself a compact JWT — use its JSON string value when it parses
    let inner = payloadText;
    try { const parsed = parseJSON(payloadText); if (typeof parsed === 'string') inner = parsed; } catch { /* raw text */ }
    return decodeJWT(inner, name);
  }
  const payload = jsonOf(payloadText, null, name);
  const sigBytes = decodeSection(parts[2], 'JWT signature', name);
  const hex = [...sigBytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  return arrayOf([header, payload, hex]);
}

export { decodeSection, builtin as jwtBuiltinError, goDecode, goJsonWording, jsonOf as jwtJsonOf };
