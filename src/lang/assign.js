// L012-assign: `:=` in bodies and queries: local declaration, shadowing in nested bodies (DESIGN.md
// "Leaves"; a composite left side is L013-unify's). The special `assign` binds each name the left side
// declares to one value of the right side, per solution. The `locals` stage it exports,
// `rewriteLocals(program)`, renames each local a nested body declares apart from the same name an
// enclosing body declares, so the inner binding shadows the outer one instead of colliding with it;
// each renamed variable keeps its source name for messages. A name declared twice in one body is
// L032-declarations' compile error and is left alone, and the query's own locals are never renamed:
// their source names are the result's binding names.

import { notImplemented } from '../core/errors.js';
import { defineSpecial, defineStage, matchOf } from '../core/registry.js';
import { evaluate } from '../core/eval.js';

const LEAF = 'L012-assign';

/** Whether `term` is a variable the left side of an assignment declares. */
function isVar(term) {
  return term !== undefined && term.kind === 'Var';
}

/** Every variable name a term declares as a pattern: a bare var, or through an array or object pattern. */
function varsOf(term, into = []) {
  if (term === undefined || typeof term !== 'object') return into;
  if (term.kind === 'Var') into.push(term.name);
  if (term.kind === 'ArrayTerm' || term.kind === 'SetTerm') for (const it of term.items) varsOf(it, into);
  if (term.kind === 'ObjectTerm') for (const [, v] of term.entries) varsOf(v, into);
  return into;
}

/** The names `body` itself declares: an assignment's pattern vars, or a `some` declaration's vars. */
function declaredNamesIn(body) {
  const names = [];
  for (const lit of body) {
    if (lit.kind === 'Expr' && lit.term.kind === 'Call' && lit.term.target?.name === 'assign') {
      varsOf(lit.term.args[0], names);
    }
    if (lit.kind === 'Some') for (const v of lit.vars) if (v.kind === 'Var') names.push(v.name);
  }
  return names;
}

function renameTerm(term, name, fresh) {
  if (term === undefined || typeof term !== 'object') return;
  if (term.kind === 'Var' && term.name === name) {
    term.name = fresh;
    term.sourceName = name;
    return;
  }
  if (term.kind === 'Ref') {
    renameTerm(term.head, name, fresh);
    for (const s of term.path) renameTerm(s, name, fresh);
    return;
  }
  if (term.kind === 'Call') {
    renameTerm(term.fn, name, fresh);
    for (const a of term.args) renameTerm(a, name, fresh);
    return;
  }
  if (term.kind === 'ArrayTerm' || term.kind === 'SetTerm') {
    for (const it of term.items) renameTerm(it, name, fresh);
    return;
  }
  if (term.kind === 'ObjectTerm') {
    for (const [k, v] of term.entries) {
      renameTerm(k, name, fresh);
      renameTerm(v, name, fresh);
    }
    return;
  }
  if (term.kind === 'ArrayCompr' || term.kind === 'SetCompr') {
    renameTerm(term.term, name, fresh);
    renameBody(term.body, name, fresh);
    return;
  }
  if (term.kind === 'ObjectCompr') {
    renameTerm(term.key, name, fresh);
    renameTerm(term.value, name, fresh);
    renameBody(term.body, name, fresh);
    return;
  }
  if (term.kind === 'Template') {
    for (const part of term.parts) if (typeof part !== 'string') renameTerm(part, name, fresh);
  }
}

function renameLiteral(lit, name, fresh) {
  if (lit.kind === 'Expr') {
    renameTerm(lit.term, name, fresh);
    return;
  }
  if (lit.kind === 'SomeIn') {
    if (lit.key) renameTerm(lit.key, name, fresh);
    renameTerm(lit.value, name, fresh);
    renameTerm(lit.domain, name, fresh);
    return;
  }
  if (lit.kind === 'Every') {
    if (lit.key) renameTerm(lit.key, name, fresh);
    renameTerm(lit.value, name, fresh);
    renameTerm(lit.domain, name, fresh);
    renameBody(lit.body, name, fresh);
    return;
  }
  if (lit.kind === 'And' || lit.kind === 'Or') {
    renameLiterals(lit.left, name, fresh);
    renameLiterals(lit.right, name, fresh);
  }
  for (const w of lit.with ?? []) renameTerm(w.value, name, fresh);
}

function renameLiterals(body, name, fresh) {
  for (const lit of body) renameLiteral(lit, name, fresh);
}

/** Rename into a nested body unless that body declares `name` itself — then that is its own local. */
function renameBody(body, name, fresh) {
  if (declaredNamesIn(body).includes(name)) return;
  renameLiterals(body, name, fresh);
}

/** The nested bodies a body opens: comprehension bodies inside its terms, Every bodies, And/Or spines. */
function nestedBodiesOf(body, visit) {
  const visitTerm = (term) => {
    if (term === undefined || typeof term !== 'object') return;
    if (term.kind === 'ArrayCompr' || term.kind === 'SetCompr' || term.kind === 'ObjectCompr') visit(term.body);
    if (term.kind === 'Ref') {
      visitTerm(term.head);
      for (const s of term.path) visitTerm(s);
      return;
    }
    if (term.kind === 'Call') {
      visitTerm(term.fn);
      for (const a of term.args) visitTerm(a);
      return;
    }
    if (term.kind === 'ArrayTerm' || term.kind === 'SetTerm') for (const it of term.items) visitTerm(it);
    if (term.kind === 'ObjectTerm') for (const [k, v] of term.entries) { visitTerm(k); visitTerm(v); }
    if (term.kind === 'Template') for (const part of term.parts) if (typeof part !== 'string') visitTerm(part);
  };
  for (const lit of body) {
    if (lit.kind === 'Expr') visitTerm(lit.term);
    if (lit.kind === 'Every') visit(lit.body);
    if (lit.kind === 'And' || lit.kind === 'Or') {
      nestedBodiesOf(lit.left, visit);
      nestedBodiesOf(lit.right, visit);
    }
    for (const w of lit.with ?? []) visitTerm(w.value);
  }
}

/** The `assign` special: the right side's values bound to the left side's declared names, per solution. */
function* assignSpecial(node, env) {
  const [lhs, rhs] = node.args;
  if (!isVar(lhs)) return;
  const match = matchOf('Var');
  if (match === undefined) return notImplemented(LEAF);
  for (const [val, e] of evaluate(rhs, env)) yield* match(lhs, val, e);
}

/**
 * The `locals` stage: each local declared by `:=` or `some` renamed apart from every other name that
 * encloses it, keeping the source name for messages (DESIGN.md "Compile stages"). Only a real shadow is
 * renamed: a nested body redeclaring a name an enclosing body declares. The query's own locals keep
 * their source names — those names are the result's binding names.
 */
export function rewriteLocals(program) {
  let counter = 0;
  const rewriteBody = (body, outerDeclared) => {
    const declared = declaredNamesIn(body);
    for (const name of declared) {
      // A name declared twice in one body is L032-declarations' compile error: leave it whole.
      if (!outerDeclared.includes(name) || declared.filter((n) => n === name).length > 1) continue;
      const fresh = `${name}$${++counter}`;
      renameLiterals(body, name, fresh);
    }
    const carried = [...new Set([...outerDeclared, ...declared])];
    nestedBodiesOf(body, (nested) => rewriteBody(nested, carried));
  };
  for (const mod of program.modules) {
    for (const rule of mod.rules) rewriteRule(rule, rewriteBody);
  }
  if (program.query !== null && program.query !== undefined) rewriteBody(program.query, []);
}

function rewriteRule(rule, rewriteBody) {
  rewriteBody(rule.body, []);
  if (rule.else !== null && rule.else !== undefined) rewriteRule(rule.else, rewriteBody);
}

defineSpecial('assign', assignSpecial);
defineStage('locals', rewriteLocals);
