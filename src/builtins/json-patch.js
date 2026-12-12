// L064-json-patch: json.patch (RFC 6902 over Rego values — sets included — per OPA v1.23.0's EditTree semantics) and
// json.pointer_escape. Paths are "/"-separated strings (~0/~1 escapes, leading slashes trimmed) or arrays of segment
// values. Notable OPA behaviours reproduced here: add into a set requires key == value; array indexes accept numbers or
// number strings ("-" appends, leading zeros and "1e0"-style strings rejected); replace deletes before checking 'value';
// missing 'path' is reported before missing 'op'; updates rebuild the path spine, never just the touched child.

import { defineBuiltin } from '../core/registry.js';
import { operandOf, operandError, builtinError } from '../core/operands.js';
import { arrayOf, isString, isNumber, isObject, isSet, isArray, objectOf, setOf, equal } from '../core/value.js';

const NAME = 'json.patch';

function show(v) {
  if (isString(v)) return JSON.stringify(v);
  if (isNumber(v)) return v.text;
  try {
    return JSON.stringify(v, (_, x) => (isNumber(x) ? Number(x.text) : x));
  } catch {
    return String(v);
  }
}

function goType(v) {
  if (isString(v)) return 'ast.String';
  if (isNumber(v)) return 'ast.Number';
  if (v === true || v === false) return 'ast.Boolean';
  if (v === null) return 'ast.Null';
  if (isArray(v)) return '*ast.Array';
  if (isObject(v)) return 'ast.Object';
  if (isSet(v)) return 'ast.Set';
  return typeof v;
}

// parsePath: a "/"-separated string (all leading slashes trimmed, ~0/~1 unescaped) or an array of segment values.
function parsePath(term) {
  if (isString(term)) {
    if (term === '') return [];
    const s = term.replace(/^\/+/, '');
    if (s === '') return [''];
    return s.split('/').map((part) => part.replaceAll('~1', '/').replaceAll('~0', '~'));
  }
  if (isArray(term)) return [...term];
  throw builtinError(NAME, `must be one of {set, array} containing string paths or array of path segments but got ${goType(term)}`);
}

// toIndex: array path elements — a RegoNumber or a decimal string ("-" appends; leading zeros rejected).
function toIndex(key, length) {
  if (isNumber(key)) {
    if (!/^-?[0-9]+$/.test(key.text)) throw builtinError(NAME, 'invalid number type for indexing');
    return parseInt(key.text, 10);
  }
  if (isString(key)) {
    if (key === '-') return length;
    if (!/^-?[0-9]+$/.test(key)) throw builtinError(NAME, 'invalid string for indexing');
    if (key !== '0' && key.startsWith('0')) throw builtinError(NAME, 'leading zeros are not allowed in JSON paths');
    return parseInt(key, 10);
  }
  throw builtinError(NAME, 'invalid type for indexing');
}

// Unfold walks the intermediate path (all segments), OPA's Unfold: every step must exist; scalars in the middle fail.
function unfold(doc, segs) {
  let v = doc;
  for (const seg of segs) {
    if (isObject(v)) {
      if (!v.has(seg)) throw builtinError(NAME, `path ${show(seg)} does not exist in object term ${show(v)}`);
      v = v.get(seg);
    } else if (isSet(v)) {
      if (!v.has(seg)) throw builtinError(NAME, `path ${show([seg])} does not exist in set term ${show(v)}`);
      v = seg; // a set member's value is the member itself
    } else if (isArray(v)) {
      const idx = toIndex(seg, v.length);
      if (idx < 0 || idx >= v.length) throw builtinError(NAME, `path ${show(isNumber(seg) ? seg.text : seg)} does not exist in array term ${show(v)}`);
      v = v[idx];
    } else {
      throw builtinError(NAME, `expected composite type for path ${show(seg)}, found value: ${show(v)} (type: ${goType(v)})`);
    }
  }
  return v;
}

// Insert the last segment's key/value into the container `parent` (already unfolded).
function insertInto(parent, key, value) {
  if (isObject(parent)) return objectOf([...parent.entries(), [key, value]]);
  if (isSet(parent)) {
    if (!equal(key, value)) throw builtinError(NAME, `set key ${show(key)} does not equal value to be inserted ${show(value)}`);
    return setOf([...parent.values(), value]);
  }
  if (isArray(parent)) {
    const idx = toIndex(key, parent.length);
    if (idx < 0 || idx > parent.length) throw builtinError(NAME, 'index for array insertion out of bounds');
    const out = [...parent];
    out.splice(idx, 0, value);
    return arrayOf(out);
  }
  throw builtinError(NAME, `expected composite type, found value: ${show(parent)} (type: ${goType(parent)})`);
}

function deleteFrom(parent, key) {
  if (isObject(parent)) {
    if (!parent.has(key)) throw builtinError(NAME, `cannot delete child key ${show(key)} that does not exist`);
    return objectOf(parent.entries().filter(([k]) => !equal(k, key)));
  }
  if (isSet(parent)) {
    if (!parent.has(key)) throw builtinError(NAME, `cannot delete child key ${show(key)} that does not exist`);
    return setOf(parent.values().filter((x) => !equal(x, key)));
  }
  if (isArray(parent)) {
    const idx = toIndex(key, parent.length);
    if (idx < 0 || idx >= parent.length) throw builtinError(NAME, 'index for array delete out of bounds');
    return arrayOf(parent.filter((_, i) => i !== idx));
  }
  throw builtinError(NAME, `expected composite type, found value: ${show(parent)} (type: ${goType(parent)})`);
}

// Rebuild the path spine bottom-up, applying `fn` at the end of `segs` (OPA's EditTree with a functional flavour).
function update(doc, segs, fn) {
  if (segs.length === 0) return fn(doc);
  const seg = segs[0];
  if (isObject(doc)) {
    if (!doc.has(seg)) throw builtinError(NAME, `path ${show(seg)} does not exist in object term ${show(doc)}`);
    return objectOf(doc.entries().map(([k, v]) => (equal(k, seg) ? [k, update(v, segs.slice(1), fn)] : [k, v])));
  }
  if (isSet(doc)) {
    if (!doc.has(seg)) throw builtinError(NAME, `path ${show([seg])} does not exist in set term ${show(doc)}`);
    return setOf(doc.values().map((x) => (equal(x, seg) ? update(x, segs.slice(1), fn) : x)));
  }
  if (isArray(doc)) {
    const idx = toIndex(seg, doc.length);
    if (idx < 0 || idx >= doc.length) throw builtinError(NAME, `path ${show(isNumber(seg) ? seg.text : seg)} does not exist in array term ${show(doc)}`);
    return arrayOf(doc.map((x, j) => (j === idx ? update(x, segs.slice(1), fn) : x)));
  }
  throw builtinError(NAME, `expected composite type for path ${show(seg)}, found value: ${show(doc)} (type: ${goType(doc)})`);
}

function getPath(doc, segs) {
  return unfold(doc, segs);
}

function applyPatches(doc, operations) {
  let current = doc;
  for (const opTerm of operations) {
    if (!isObject(opTerm)) {
      throw builtinError(NAME, 'must be an array of JSON-Patch objects, but at least one element is not an object');
    }
    const pathTerm = opTerm.get('path');
    if (pathTerm === undefined) throw builtinError(NAME, "missing required attribute 'path'");
    const opValue = opTerm.get('op');
    if (opValue === undefined) throw builtinError(NAME, "missing required attribute 'op'");
    if (!isString(opValue)) throw builtinError(NAME, `attribute 'op' must be a string but found: ${goType(opValue)}`);
    const segs = parsePath(pathTerm);

    switch (opValue) {
      case 'add': {
        const value = opTerm.get('value');
        if (value === undefined) throw builtinError(NAME, "missing required attribute 'value'");
        current = segs.length === 0 ? value : update(current, segs.slice(0, -1), (parent) => insertInto(parent, segs[segs.length - 1], value));
        break;
      }
      case 'remove':
        current = segs.length === 0 ? null : update(current, segs.slice(0, -1), (parent) => deleteFrom(parent, segs[segs.length - 1]));
        break;
      case 'replace': {
        current = segs.length === 0 ? null : update(current, segs.slice(0, -1), (parent) => deleteFrom(parent, segs[segs.length - 1]));
        const value = opTerm.get('value');
        if (value === undefined) throw builtinError(NAME, "missing required attribute 'value'");
        current = segs.length === 0 ? value : update(current, segs.slice(0, -1), (parent) => insertInto(parent, segs[segs.length - 1], value));
        break;
      }
      case 'move': {
        const fromValue = opTerm.get('from');
        if (fromValue === undefined) throw builtinError(NAME, "missing required attribute 'from'");
        const from = parsePath(fromValue);
        const chunk = getPath(current, from);
        current = from.length === 0 ? null : update(current, from.slice(0, -1), (parent) => deleteFrom(parent, from[from.length - 1]));
        current = segs.length === 0 ? chunk : update(current, segs.slice(0, -1), (parent) => insertInto(parent, segs[segs.length - 1], chunk));
        break;
      }
      case 'copy': {
        const fromValue = opTerm.get('from');
        if (fromValue === undefined) throw builtinError(NAME, "missing required attribute 'from'");
        const from = parsePath(fromValue);
        const chunk = getPath(current, from);
        current = segs.length === 0 ? chunk : update(current, segs.slice(0, -1), (parent) => insertInto(parent, segs[segs.length - 1], chunk));
        break;
      }
      case 'test': {
        const chunk = getPath(current, segs);
        const value = opTerm.get('value');
        if (value === undefined) throw builtinError(NAME, "missing required attribute 'value'");
        if (!equal(chunk, value)) {
          throw builtinError(NAME, `value from EditTree != patch value.\n\nExpected: ${show(value)}\n\nFound: ${show(chunk)}`);
        }
        break;
      }
      default:
        throw builtinError(NAME, `unrecognized op: '${opValue}'`);
    }
  }
  return current;
}

defineBuiltin('json.patch', {
  fn: (vals) => {
    operandOf('json.patch', 1, vals[0], 'object', 'array', 'set', 'string', 'number', 'boolean', 'null');
    const operations = operandOf('json.patch', 2, vals[1], 'array');
    return applyPatches(vals[0], operations);
  },
});

defineBuiltin('json.pointer_escape', {
  fn: (vals) => {
    const s = operandOf('json.pointer_escape', 1, vals[0], 'string');
    return s.replaceAll('~', '~0').replaceAll('/', '~1');
  },
});
