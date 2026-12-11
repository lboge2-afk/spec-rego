// L008-default: `default` rules and functions: the value when every definition is undefined (DESIGN.md
// "Leaves"). A default rule set carries one default rule beside its definitions; when no definition's
// body holds, the rule set answers the default rule's value — the value term evaluated over a fresh
// env, or `true` when the head is a bare name. A default function still refuses as L011-functions'
// not-implemented error. The `default` rule-kind evaluator registered here answers that fallback; the
// complete-rule evaluator consults it on an empty definition set.

import { Env } from '../core/env.js';
import { notImplemented } from '../core/errors.js';
import { defineRule } from '../core/registry.js';
import { evaluate } from '../core/eval.js';

const LEAF = 'L008-default';

/**
 * The value the default rule set `rs` answers when every definition is undefined: the default rule's
 * value term over a fresh env, `true` for a bare-name head, or undefined when there is no default rule.
 */
export function defaultRuleValue(rs, ctx) {
  const rule = rs.default;
  if (rule === null || rule === undefined) return undefined;
  if (rule.ref?.path?.length >= 2) return undefined;
  if (rule.value === null) return true;
  for (const [v] of evaluate(rule.value, Env.of(ctx))) return v;
  return undefined;
}

/** The `default` rule-kind evaluator: one row holding the fallback value, or none (an undefined rule set). */
function* evalDefaultRuleSet(rs, ctx) {
  if (rs.kind === 'function') return notImplemented(LEAF);
  const v = defaultRuleValue(rs, ctx);
  if (v !== undefined) yield v;
}

defineRule('default', evalDefaultRuleSet);
