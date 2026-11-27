import {
  evaluate, parseExpression, typecheck, typeOfFrom, type ExprNode, type ExprType, type FxConverter,
} from '../metadata-advanced/expr';
import type { RuleViolation } from './validation.service';

export type RuleDef = {
  name: string;
  expression: string;
  errorMessage: string;
  errorField?: string | null;
};

const dig = (rec: Record<string, unknown> | null | undefined, path: string[]): unknown => {
  let cur: unknown = rec;
  for (const p of path) {
    if (cur === null || cur === undefined || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[p];
  }
  return cur;
};

export type EngineInput = {
  after: Record<string, unknown>;
  before?: Record<string, unknown> | null;
  /** Static types of every field path used by the rules. */
  typeOf: (path: string[]) => ExprType | undefined;
  /** Values reached through relations (e.g. `account.name`), pre-loaded by the caller; keyed by dotted path. */
  related?: Record<string, unknown>;
  fx?: FxConverter;
  now?: Date;
};

/** Rules whose expression does not parse or typecheck are reported as violations of the rule itself (fail closed). */
export function evaluateRules(rules: RuleDef[], input: EngineInput): RuleViolation[] {
  const out: RuleViolation[] = [];
  for (const rule of rules) {
    let ast: ExprNode;
    let types: Map<ExprNode, ExprType>;
    try {
      ast = parseExpression(rule.expression);
      ({ types } = typecheck(ast, input.typeOf));
    } catch (e) {
      out.push({ rule: rule.name, message: `Validation rule "${rule.name}" is misconfigured: ${(e as Error).message}` });
      continue;
    }
    const get = (src: Record<string, unknown> | null | undefined) => (path: string[]) =>
      path.length > 1 && input.related && Object.prototype.hasOwnProperty.call(input.related, path.join('.'))
        ? input.related[path.join('.')]
        : dig(src, path);
    const result = evaluate(ast, {
      get: get(input.after),
      // On create there is no previous record: PRIOR() reads as null.
      prior: input.before ? get(input.before) : () => null,
      now: input.now,
      fx: input.fx,
      typeOf: typeOfFrom(types),
    });
    // Must evaluate true; only a definite `false` rejects (null = unknown passes, like a SQL CHECK).
    if (result === false) out.push({ rule: rule.name, field: rule.errorField ?? undefined, message: rule.errorMessage });
  }
  return out;
}
