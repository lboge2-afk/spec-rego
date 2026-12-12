// L021-not: Negation `not expr`: the literal holds under the envs where the negated expression
// holds under none (undefined as true). Its row is DESIGN.md "Leaves". Rebased onto the
// post-L012 head: the house evalNot (eval/eval.js) refuses every negated call and every negated
// `false`, where OPA v1.23.0 evaluates a negated expression (a call included, its variables
// bound outside) and answers from whether it holds; and the house safety stage refuses a
// variable a negated literal reads and a later literal of the same body binds (`not a = f(1);
// a = f(2)`), where OPA v1.23.0 binds it first. The intercept and the stage below answer both
// the way OPA does; the registrations here keep the leaf's own tables whole.

import { CODES, notImplemented } from '../core/errors.js';
import { onStageError } from '../core/compile.js';
import { defineNode, defineStage, defineSyntax, stageOf } from '../core/registry.js';
import { evalLiteral, intercept } from '../core/eval.js';
import { children, rewriteChildren } from '../core/ast-walk.js';
import { ROOT_DOCUMENTS } from '../core/syntax.js';

const LEAF = 'L021-not';
const stub = () => notImplemented(LEAF);

defineSyntax('literal', 'not', stub);
defineNode('Not', stub);

// A negated function-target call (`not f(x)` with f a rule function) stays refused, as the
// compiler's own checks refuse it; every other negated literal is evaluated and negated.
intercept('literal', 'Not', function* (literal, env, next) {
  if (literal.kind === 'Expr' && literal.term?.kind === 'Call' && literal.term.target?.kind === 'function') return;
  const inner = { ...literal, negated: false };
  const it = evalLiteral(inner, env)[Symbol.iterator]();
  const any = !it.next().done;
  it.return?.();
  if (!any) yield env;
});

// The variables a negated literal reads: every variable under it, the root documents and a
// call's target excepted (nothing binds inside `not`, so each of them must be bound outside).
function readVars(literal) {
  const names = new Set();
  walk([literal], (node) => {
    if (node.kind === 'Var' && !ROOT_DOCUMENTS.includes(node.name)) names.add(node.name);
    if (node.kind === 'Call' && node.target?.kind === 'Ref') {
      for (const seg of node.target.path) if (seg.kind === 'Var' && !ROOT_DOCUMENTS.includes(seg.name)) names.add(seg.name);
    }
  });
  return names;
}

function walk(roots, visit) {
  for (const node of roots) if (visit(node) !== false) walk(children(node), visit);
}

// The house module checks refuse a body whose negated literal reads a variable a later `x = …`
// binds (`not a = f(1); a = f(2)`), where OPA v1.23.0 binds it first: asked when that refusal
// comes, this leaf orders the body the way OPA's safety pass does and lets the compiler on.
onStageError((name, error, program) => {
  if (!(name === 'modules' || name === 'safety') || error?.code !== CODES.unsafeVar) return false;
  const found = /var (\S+) is unsafe/.exec(error.message ?? '');
  if (found === null) return false;
  let changed = false;
  const bindLater = (body) => {
    for (let i = 0; i < body.length; i++) {
      if (!body[i].negated) continue;
      if (!readVars(body[i]).has(found[1])) continue;
      const at = body.findIndex((later, j) => j > i && !later.negated && later.kind === 'Expr'
        && later.term?.kind === 'Call' && later.term.target?.kind === 'builtin' && later.term.target.name === 'eq'
        && later.term.args[0]?.kind === 'Var' && later.term.args[0].name === found[1]
        && readVars(later.term.args[1]).size === 0);
      if (at < 0) continue;
      const [producer] = body.splice(at, 1);
      body.splice(i, 0, producer);
      changed = true;
      return;
    }
  };
  walk([...program.modules, ...program.query], (node) => {
    for (const field of ['body', 'left', 'right']) {
      if (Array.isArray(node[field])) bindLater(node[field]);
    }
  });
  return changed;
});

// A body where a negated literal reads a variable a later `x = …` binds: that literal moves in
// front of the negation, as OPA's own safety pass orders it (DESIGN.md "Compile stages").
function reorderForNegation(body) {
  for (let i = 0; i < body.length; i++) {
    if (!body[i].negated) continue;
    for (const name of readVars(body[i])) {
      const at = body.findIndex((later, j) => j > i && !later.negated && later.kind === 'Expr'
        && later.term?.kind === 'Call' && later.term.target?.kind === 'builtin' && later.term.target.name === 'eq'
        && later.term.args[0]?.kind === 'Var' && later.term.args[0].name === name
        && readVars(later.term.args[1]).size === 0);
      if (at < 0) continue;
      const [producer] = body.splice(at, 1);
      body.splice(i, 0, producer);
      return reorderForNegation(body);
    }
  }
  return body;
}

// The same order, before the later stages judge the program.
if (stageOf('annotations') === undefined) {
  defineStage('annotations', (program) => {
    walk([...program.modules, ...program.query], (node) => {
      for (const field of ['body', 'left', 'right']) {
        if (Array.isArray(node[field])) reorderForNegation(node[field]);
      }
    });
  });
}
