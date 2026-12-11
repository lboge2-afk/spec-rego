// L063-json-remove: json.remove (DESIGN.md "Leaves"). Mirror of json.filter: the set/array of paths names the subtrees
// to drop; a path's leaf drops its whole subtree. OPA v1.23.0: paths become a tree (null leaves) removed from the value.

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

function pathsToObject(paths) {
  const root = new Map();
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

function isRegoObject(v) {
  return v !== null && typeof v === 'object' && v.constructor.name === 'RegoObject';
}

function removeDeep(v, tree) {
  if (Array.isArray(v)) {
    const out = [];
    for (let i = 0; i < v.length; i++) {
      const sub = tree.get(String(i));
      if (sub === undefined) {
        out.push(v[i]);
      } else if (sub !== null && sub.size > 0) {
        out.push(removeDeep(v[i], sub));
      }
      // null leaf or empty tree node: the element is dropped
    }
    return arrayOf(out);
  }
  if (!isRegoObject(v)) return v;
  const out = [];
  for (const [k, val] of v.entries()) {
    const sub = tree.get(k);
    if (sub === undefined) {
      out.push([k, val]);
    } else if (sub !== null && sub.size > 0) {
      out.push([k, removeDeep(val, sub)]);
    }
  }
  return objectOf(out);
}

defineBuiltin('json.remove', {
  fn: (vals) => {
    const obj = operandOf('json.remove', 1, vals[0], 'object');
    const raw = vals[1];
    if (!Array.isArray(raw) && raw?.constructor?.name !== 'RegoSet') {
      throw operandTypeError('json.remove', 2, raw, 'set', 'array');
    }
    const list = Array.isArray(raw) ? raw : [...raw];
    const paths = list.map((p) => {
      if (!isString(p) && !Array.isArray(p)) {
        throw operandError('json.remove', 2, `must be one of {set, array} containing string paths or array of path segments but got ${typeName(p)}`);
      }
      return parsePath('json.remove', p);
    });
    const tree = pathsToObject(paths);
    return removeDeep(obj, tree);
  },
});
