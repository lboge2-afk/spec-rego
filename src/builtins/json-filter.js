// L062-json-filter: json.filter (DESIGN.md "Leaves"). The second operand is a set or array of paths — each a "/"-separated
// string (with ~0/~1 escapes, leading slashes trimmed) or an array of segment values — naming the subtrees to keep; a
// path's leaf keeps its whole subtree. OPA v1.23.0: paths become a tree (null leaves) and the value is filtered against it.

import { defineBuiltin } from '../core/registry.js';
import { operandOf, operandTypeError, operandError } from '../core/operands.js';
import { arrayOf, isString, objectOf, typeName } from '../core/value.js';

function parsePath(name, term) {
  if (isString(term)) {
    if (term === '') return [];
    const s = term.replace(/^\/+/, '');
    if (s === '') return [''];
    return s.split('/').map((part) => part.replaceAll('~1', '/').replaceAll('~0', '~'));
  }
  if (Array.isArray(term)) return [...term];
  throw operandTypeError(name, 2, term, 'string', 'array');
}

// Build the filter tree: path segments nested; a path's last segment maps to null (keep-whole marker).
function pathsToObject(paths) {
  const root = new Map(); // key -> {tree: Map|null}
  for (const path of paths) {
    let node = root;
    let done = path.length === 0;
    for (let i = 0; i < path.length - 1 && !done; i++) {
      const child = node.get(path[i]);
      if (child === undefined) {
        const obj = new Map();
        node.set(path[i], obj);
        node = obj;
      } else if (child === null) {
        done = true;
      } else {
        node = child;
      }
    }
    if (!done) node.set(path[path.length - 1], null);
  }
  return root;
}

defineBuiltin('json.filter', {
  fn: (vals) => {
    const obj = operandOf('json.filter', 1, vals[0], 'object');
    const raw = vals[1];
    if (!Array.isArray(raw) && raw?.constructor?.name !== 'RegoSet') {
      throw operandTypeError('json.filter', 2, raw, 'set', 'array');
    }
    const list = Array.isArray(raw) ? raw : [...raw];
    const paths = list.map((p) => {
      if (!isString(p) && !Array.isArray(p)) {
        throw operandError('json.filter', 2, `must be one of {set, array} containing string paths or array of path segments but got ${typeName(p)}`);
      }
      return parsePath('json.filter', p);
    });
    const tree = pathsToObject(paths);
    return filterObject(obj, tree);
  },
});

function filterObject(obj, tree) {
  const out = [];
  for (const [k, v] of obj.entries()) {
    const sub = tree.get(k);
    if (sub === undefined) continue;
    if (sub === null) {
      out.push([k, v]);
    } else if (sub.size === 0) {
      out.push([k, v]);
    } else {
      out.push([k, filterDeep(v, sub)]);
    }
  }
  return objectOf(out);
}

// Descend into objects and arrays; a null leaf keeps the whole subtree; non-containers are kept as they are.
function filterDeep(v, tree) {
  if (Array.isArray(v)) {
    const out = [];
    for (let i = 0; i < v.length; i++) {
      const sub = tree.get(String(i));
      if (sub === undefined) continue;
      if (sub === null || sub.size === 0) out.push(v[i]);
      else out.push(filterDeep(v[i], sub));
    }
    return arrayOf(out);
  }
  const t = v && typeof v === 'object' && v.constructor.name === 'RegoObject' ? v : null;
  if (t === null) return v;
  return filterObject(t, tree);
}

export { arrayOf };
