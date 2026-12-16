import { memoInBulk } from '../../core/records/bulk-memo';
import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { row, rows, type Tx } from '../../core/db/db.service';
import { bindSql, makeSink } from '../metadata-advanced/bind-sql';
import { collectFieldRefs, parseExpression, validateExpression, type ExprType } from '../metadata-advanced/expr';
import { resolveColumn, rowSource, type ColumnCtx } from '../metadata-advanced/field-sql';
import { loadObjectDefs, type ObjectDef, type ObjectDefs } from '../metadata-advanced/object-def';
import { FxService } from '../formula/fx';
import { evaluateRules, type RuleDef } from './validation-engine';
import { unprocessable } from '../../core/http/problem';
import type { RecordWriteHook, RecordWriteHookInput } from '../../core/records/write-hooks';

export type RuleViolation = { rule: string; field?: string; message: string };

export type ValidationRule = RuleDef & {
  id: string;
  objectId: string;
  description: string | null;
  isActive: boolean;
};

export type RuleInput = {
  name: string;
  expression: string;
  errorMessage: string;
  errorField?: string | null;
  description?: string | null;
  isActive?: boolean;
};

type RuleRow = {
  id: string; object_id: string; name: string; description: string | null; expression: string;
  error_message: string; error_field: string | null; is_active: boolean;
};
const toRule = (r: RuleRow): ValidationRule => ({
  id: r.id, objectId: r.object_id, name: r.name, description: r.description, expression: r.expression,
  errorMessage: r.error_message, errorField: r.error_field, isActive: r.is_active,
});

export class RuleDefinitionError extends Error {
  readonly status = 400;
}

@Injectable()
export class ValidationService {
  constructor(private readonly fx: FxService = new FxService()) {}

  private typeResolver(defs: ObjectDefs, object: ObjectDef) {
    const ctx: ColumnCtx = { defs, object, alias: 't', sink: { param: () => '$0' } };
    return (p: string[]) => resolveColumn({ ...ctx, aliasSeq: { n: 0 } }, p)?.type;
  }

  /** Throws RuleDefinitionError when the expression is invalid or does not return a boolean. */
  private assertValid(defs: ObjectDefs, object: ObjectDef, input: Pick<RuleInput, 'expression' | 'errorField'>) {
    const res = validateExpression(input.expression, this.typeResolver(defs, object), { expect: 'boolean' });
    if (!res.ok) throw new RuleDefinitionError(`Invalid expression: ${res.error.message}`);
    if (input.errorField && !object.field(input.errorField)) {
      throw new RuleDefinitionError(`Unknown error field '${input.errorField}'`);
    }
  }

  async list(tx: Tx, objectId: string): Promise<ValidationRule[]> {
    const r = await memoInBulk(`rules:${objectId}`, () => rows<RuleRow>(tx, sql`select * from validation_rule where object_id = ${objectId} order by name`));
    return r.map(toRule);
  }

  async create(tx: Tx, tenantId: string, defs: ObjectDefs, object: ObjectDef, input: RuleInput): Promise<ValidationRule> {
    this.assertValid(defs, object, input);
    const r = await row<RuleRow>(
      tx,
      sql`insert into validation_rule (tenant_id, object_id, name, description, expression, error_message, error_field, is_active)
          values (${tenantId}, ${object.id}, ${input.name}, ${input.description ?? null}, ${input.expression},
                  ${input.errorMessage}, ${input.errorField ?? null}, ${input.isActive ?? true}) returning *`,
    );
    return toRule(r!);
  }

  async update(tx: Tx, defs: ObjectDefs, id: string, patch: Partial<RuleInput>): Promise<ValidationRule> {
    const cur = await row<RuleRow>(tx, sql`select * from validation_rule where id = ${id}`);
    if (!cur) throw new RuleDefinitionError('Rule not found');
    const object = defs.byId.get(cur.object_id)!;
    const next = {
      name: patch.name ?? cur.name,
      expression: patch.expression ?? cur.expression,
      errorMessage: patch.errorMessage ?? cur.error_message,
      errorField: patch.errorField === undefined ? cur.error_field : patch.errorField,
      description: patch.description === undefined ? cur.description : patch.description,
      isActive: patch.isActive ?? cur.is_active,
    };
    this.assertValid(defs, object, next);
    const r = await row<RuleRow>(
      tx,
      sql`update validation_rule set name = ${next.name}, expression = ${next.expression}, error_message = ${next.errorMessage},
            error_field = ${next.errorField}, description = ${next.description}, is_active = ${next.isActive}, updated_at = now()
          where id = ${id} returning *`,
    );
    return toRule(r!);
  }

  async remove(tx: Tx, id: string): Promise<void> {
    await tx.execute(sql`delete from validation_rule where id = ${id}`);
  }

  /** Values reached through relation paths (e.g. `account.name`) for the record being written. */
  private async loadRelated(tx: Tx, defs: ObjectDefs, object: ObjectDef, rules: RuleDef[], after: Record<string, unknown>) {
    const out: Record<string, unknown> = {};
    for (const rule of rules) {
      let refs;
      try {
        refs = collectFieldRefs(parseExpression(rule.expression));
      } catch {
        continue;
      }
      for (const ref of refs) {
        if (ref.path.length < 2 || ref.path.join('.') in out) continue;
        const head = object.field(ref.path[0]!);
        if (head?.type !== 'RELATION') continue;
        const target = head.relation?.targetObject ? defs.byApiName.get(head.relation.targetObject) : undefined;
        if (!target) continue;
        const raw = after[head.apiName] ?? after[`${head.apiName}Id`];
        const id = typeof raw === 'string' ? raw : (raw as { id?: string } | null | undefined)?.id;
        if (!id || !/^[0-9a-f-]{36}$/i.test(id)) { out[ref.path.join('.')] = null; continue; }
        const { values, sink } = makeSink();
        const col = resolveColumn({ defs, object: target, alias: 't', sink, aliasSeq: { n: 0 } }, ref.path.slice(1));
        if (!col) continue;
        const src = rowSource(target);
        const text = `SELECT ${col.sql} AS v FROM ${src.from} t WHERE t.id = ${sink.param(id)}::uuid AND ${src.where('t', sink)}`;
        const res = await row<{ v: unknown }>(tx, bindSql(text, values));
        out[ref.path.join('.')] = res?.v ?? null;
      }
    }
    return out;
  }

  /** Evaluates all active rules of `objectApiName` against a candidate record. Returns violations (empty = valid). */
  async check(
    tx: Tx,
    defs: ObjectDefs,
    objectApiName: string,
    after: Record<string, unknown>,
    before: Record<string, unknown> | null = null,
    onlyRules?: RuleDef[],
  ): Promise<RuleViolation[]> {
    const object = defs.byApiName.get(objectApiName);
    if (!object) return [];
    const rules: RuleDef[] =
      onlyRules ?? (await this.list(tx, object.id)).filter((r) => r.isActive);
    if (!rules.length) return [];
    const [related, fx] = await Promise.all([this.loadRelated(tx, defs, object, rules, after), this.fx.loadConverter(tx)]);
    return evaluateRules(rules, { after, before, typeOf: this.typeResolver(defs, object), related, fx });
  }

  /** "Test against record" preview for the rules editor: runs one unsaved rule against a stored record or sample JSON. */
  async test(
    tx: Tx,
    defs: ObjectDefs,
    objectApiName: string,
    rule: Pick<RuleInput, 'expression' | 'errorMessage' | 'errorField'>,
    sample: { after: Record<string, unknown>; before?: Record<string, unknown> | null },
  ) {
    const object = defs.byApiName.get(objectApiName);
    if (!object) throw new RuleDefinitionError('Unknown object');
    this.assertValid(defs, object, rule);
    const violations = await this.check(tx, defs, objectApiName, sample.after, sample.before ?? null, [
      { name: 'preview', expression: rule.expression, errorMessage: rule.errorMessage, errorField: rule.errorField },
    ]);
    return { passes: violations.length === 0, violations };
  }

  /**
   * The hook registered on the foundation's RecordWriteHookRegistry. Runs inside the write transaction for create and
   * update (single and batch). On update the candidate is the stored record overlaid with the patch.
   */
  asWriteHook(): RecordWriteHook {
    return {
      id: 'validation-rules',
      objects: '*',
      ops: ['create', 'update'],
      order: 50,
      run: async (input: RecordWriteHookInput) => {
        const defs = await loadObjectDefs(input.tx);
        const after = { ...(input.before ?? {}), ...input.patch };
        const violations = await this.check(input.tx, defs, input.object, after, input.op === 'update' ? input.before : null);
        if (violations.length) {
          throw unprocessable(
            violations.map((v) => v.message).join('; '),
            violations.map((v) => ({ field: v.field ?? '', message: v.message })),
          );
        }
      },
    };
  }
}

export type { ExprType };
