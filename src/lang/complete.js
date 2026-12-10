// L007-complete: Complete rules: `p := v`, `p = v`, `p if {…}`, `p := v if …`, ground multi-key
// heads, several definitions, the conflict error (DESIGN.md "Leaves", "Rules and documents").
//
// The evaluation of complete rule sets lives in the evaluation core; this leaf's own work is the
// rule-head normalization the compiler owes complete rules: a ground multi-key head (`p.q.r := 1`,
// `as.foo := "a"`) places its rule set at the package path followed by the head's ground prefix,
// and the rule keeps that prefix in `ref.path`. The prefix is already reflected in the rule set's
// place, so the rule evaluates as a plain single-name rule once the ground prefix is stripped —
// which is what the stage registered below does. Ref heads with a variable segment are the
// ref-head leaf's (L018) and are left alone.

import { CODES, notImplemented, regoError } from '../core/errors.js';
import { defineRule, defineStage } from '../core/registry.js';
import { refPathText, textOfCapped } from '../core/text.js';
import { equal } from '../core/value.js';
import { Env } from '../core/env.js';
import { evalBody, evaluate } from '../core/eval.js';

const LEAF = 'L007-complete';

/** Whether every segment of the rule head's `path` is a ground scalar. */
function groundPath(path) {
  return path !== undefined && path.length > 0 && path.every((seg) => seg.kind === 'Scalar');
}

/** Strips the ground prefix each complete rule keeps in `ref.path`; the rule set's place holds it. */
function normalizeCompleteHeads(program) {
  const visit = (node) => {
    if (node.rules !== null && node.rules.kind === 'complete') {
      for (const rule of node.rules.rules) {
        if (rule.ref !== null && groundPath(rule.ref.path)) rule.ref.path = [];
      }
    }
    for (const child of node.children.values()) visit(child);
  };
  visit(program.tree);
}

defineStage('annotations', normalizeCompleteHeads);

/** The value of the complete rule set `rs` under `ctx`, or undefined (the registry's rule entry). */
function completeValue(rs, ctx) {
  let first = null;
  const differing = [];
  for (const rule of rs.rules) {
    let diff = null;
    for (const env of evalBody(rule.body, Env.of(ctx))) {
      for (const [v] of rule.value === null ? [[true, env]] : evaluate(rule.value, env)) {
        if (first === null) first = { value: v, rule };
        else if (diff === null && !equal(v, first.value)) diff = { value: v, rule };
      }
    }
    if (diff !== null) differing.push(diff);
  }
  if (first === null) {
    if (rs.default !== null) {
      for (const rule of [rs.default]) {
        for (const env of evalBody(rule.body, Env.of(ctx))) {
          for (const [v] of rule.value === null ? [[true, env]] : evaluate(rule.value, env)) return v;
        }
      }
    }
    return undefined;
  }
  if (differing.length > 0) {
    const lines = [first, ...differing]
      .map(({ value, rule }) => `  ${textOfCapped(value, 80)} at module-${rule.module}.rego:${rule.line}`)
      .join('\n');
    throw regoError(CODES.evalConflict, `rule ${refPathText(rs.path)} produced conflicting values:\n${lines}`);
  }
  return first.value;
}

defineRule('complete', completeValue);

// Kept for the leaf's contract: nothing in this leaf stays unimplemented.
const stub = () => notImplemented(LEAF);
void stub;
