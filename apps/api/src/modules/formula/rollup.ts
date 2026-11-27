import type { Filter } from '@kasuwa/shared';
import { ExprError, type ExprType } from '../metadata-advanced/expr';
import { compileFormulaField, jsonContainer, registerRollupCompiler, resolveColumn, rowSource, snake, type ColumnCtx } from '../metadata-advanced/field-sql';
import { filterToSql } from '../metadata-advanced/filter-sql';
import type { FieldDef } from '../metadata-advanced/object-def';

export const ROLLUP_OPS = ['count', 'sum', 'avg', 'min', 'max'] as const;
export type RollupOp = (typeof ROLLUP_OPS)[number];

/** `settings.rollup` of a FORMULA field: aggregate over children that point back at this object. */
export type RollupConfig = {
  childObject: string;
  /** RELATION field on the child that targets this object. */
  relationField: string;
  op: RollupOp;
  /** Child field to aggregate (omit for count). */
  field?: string;
  filter?: Filter;
};

export function rollupConfigOf(field: FieldDef): RollupConfig | undefined {
  const r = field.settings.rollup as RollupConfig | undefined;
  return r && typeof r === 'object' ? r : undefined;
}

/** Correlated sub-select computing the rollup for the parent row `ctx.alias`. */
export function compileRollup(ctx: ColumnCtx, cfg: RollupConfig): { sql: string; type: ExprType } {
  if (!ROLLUP_OPS.includes(cfg.op)) throw new ExprError(`Unknown rollup op ${cfg.op}`);
  const child = ctx.defs.byApiName.get(cfg.childObject);
  if (!child) throw new ExprError(`Unknown child object ${cfg.childObject}`);
  const rel = child.field(cfg.relationField);
  if (!rel || rel.type !== 'RELATION' || rel.relation?.targetObject !== ctx.object.apiName) {
    throw new ExprError(`${cfg.childObject}.${cfg.relationField} is not a relation to ${ctx.object.apiName}`);
  }
  const ca = 'ru';
  const cctx: ColumnCtx = { ...ctx, object: child, alias: ca, depth: (ctx.depth ?? 0) + 1, aliasSeq: { n: 10 } };
  const src = rowSource(child);
  const link = child.storage === 'table' && rel.isSystem
    ? `${ca}.${snake(rel.apiName)}_id`
    : `(${jsonContainer(child, ca)}->>'${rel.apiName}')::uuid`;
  const parentId = `${ctx.alias}.id`;
  const where = [`${link} = ${parentId}`, src.where(ca, ctx.sink)];
  if (cfg.filter) where.push(filterToSql(cctx, cfg.filter));
  if (cfg.op === 'count') {
    return { sql: `(SELECT count(*) FROM ${src.from} ${ca} WHERE ${where.join(' AND ')})::numeric`, type: 'number' };
  }
  if (!cfg.field) throw new ExprError(`Rollup ${cfg.op} needs a field`);
  const col = resolveColumn(cctx, cfg.field.split('.'));
  if (!col) throw new ExprError(`Unknown rollup field ${cfg.field}`);
  if (cfg.op !== 'min' && cfg.op !== 'max' && col.type !== 'number') throw new ExprError(`${cfg.op} needs a numeric field`);
  if (col.type !== 'number' && col.type !== 'date' && col.type !== 'datetime') throw new ExprError('Rollup field must be number or date');
  const agg = cfg.op === 'sum' ? `coalesce(sum(${col.sql}), 0)` : `${cfg.op}(${col.sql})`;
  return { sql: `(SELECT ${agg} FROM ${src.from} ${ca} WHERE ${where.join(' AND ')})`, type: col.type };
}

/** SQL + result type for any FORMULA field (expression or rollup), evaluated against `ctx.alias`. */
export function compileAnyFormula(ctx: ColumnCtx, field: FieldDef): { sql: string; type: ExprType } {
  const roll = rollupConfigOf(field);
  const out = roll ? compileRollup(ctx, roll) : compileFormulaField(ctx, field);
  if (!out) throw new ExprError(`Formula ${field.apiName} cannot be compiled`);
  return out;
}

registerRollupCompiler((ctx, field) => {
  const cfg = rollupConfigOf(field);
  return cfg ? compileRollup(ctx, cfg) : undefined;
});
