import { COMPOSITE_SUBFIELDS, type FieldType } from '@kasuwa/shared';
import { ExprError, compileToSql, exprTypeOfField, parseExpression, typecheck, type ExprType } from './expr';
import type { FieldDef, ObjectDef, ObjectDefs } from './object-def';

export type ParamSink = { param: (v: unknown) => string };

export type ColumnCtx = {
  defs: ObjectDefs;
  object: ObjectDef;
  /** SQL alias of the row source for `object`. */
  alias: string;
  sink: ParamSink;
  depth?: number;
  aliasSeq?: { n: number };
};

export const snake = (s: string) => s.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

/** Real column of a system field (settings.column overrides snake_case, matching the foundation). */
export const columnOf = (f: { apiName: string; settings?: Record<string, unknown> }) =>
  typeof f.settings?.column === 'string' ? f.settings.column : snake(f.apiName);

/** `account.name` may name the relation field `account` or `accountId`. */
export function fieldByPathHead(o: ObjectDef, name: string): FieldDef | undefined {
  const f = o.field(name);
  if (f) return f;
  const alt = o.field(`${name}Id`);
  return alt && alt.type === 'RELATION' ? alt : undefined;
}

const MAX_DEPTH = 6;

type RollupCompiler = (ctx: ColumnCtx, field: FieldDef) => { sql: string; type: ExprType } | undefined;
let rollupCompiler: RollupCompiler | undefined;
/** Registered by the formula module to avoid a circular import. */
export function registerRollupCompiler(fn: RollupCompiler) {
  rollupCompiler = fn;
}

/** SQL container holding a record's custom/generic values. */
export function jsonContainer(o: ObjectDef, alias: string): string {
  return o.storage === 'generic' ? `${alias}.data` : `${alias}.custom`;
}

/** Row source predicate for an object (generic objects share `custom_record`). */
export function rowSource(o: ObjectDef): { from: string; where: (alias: string, sink: ParamSink) => string } {
  if (o.storage === 'generic') {
    return {
      from: 'custom_record',
      where: (a, sink) => `${a}.object_id = ${sink.param(o.id)}::uuid AND ${a}.deleted_at IS NULL`,
    };
  }
  return { from: `"${o.tableName}"`, where: (a) => `${a}.deleted_at IS NULL` };
}

const SAFE_IDENT = /^[a-z_][a-z0-9_]*$/;
const safeTable = (t: string) => {
  if (!SAFE_IDENT.test(t)) throw new ExprError(`Unsafe table name ${t}`);
  return t;
};

function formulaResultType(f: FieldDef): ExprType | undefined {
  const t = f.settings.resultType;
  return t === 'number' || t === 'text' || t === 'boolean' || t === 'date' || t === 'datetime' ? t : undefined;
}

function castJson(container: string, key: string, t: ExprType): string {
  const raw = `${container}->>'${key}'`;
  switch (t) {
    case 'number': return `(${raw})::numeric`;
    case 'boolean': return `(${raw})::boolean`;
    case 'date': return `(${raw})::date`;
    case 'datetime': return `(${raw})::timestamptz`;
    case 'money': return `(${container}->'${key}')`;
    default: return `(${raw})`;
  }
}

/** Key of a value inside the json container; api names are validated by metadata, but re-check here. */
function safeKey(k: string) {
  if (!/^[a-z][a-zA-Z0-9]{0,62}$/.test(k)) throw new ExprError(`Unsafe field name ${k}`);
  return k;
}

/**
 * Resolves an expression field path to a typed SQL fragment, following relations through correlated sub-selects.
 * Returns undefined for unknown or non-expression-compatible fields.
 */
export function resolveColumn(ctx: ColumnCtx, path: string[]): { sql: string; type: ExprType } | undefined {
  const depth = ctx.depth ?? 0;
  if (depth > MAX_DEPTH) throw new ExprError('Formula nesting too deep (cycle?)');
  const [head, ...rest] = path;
  const field = fieldByPathHead(ctx.object, head!);
  if (!field || !field.isActive) return undefined;
  const container = jsonContainer(ctx.object, ctx.alias);
  // Standard columns (and a generic object's base columns) are real columns; custom fields live in json.
  const onTable = !field.isCustom;

  if (field.type === 'RELATION' || field.type === 'MORPH_RELATION') {
    const idExpr = field.type === 'MORPH_RELATION'
      ? `(${container}->'${safeKey(field.apiName)}'->>'id')`
      : onTable ? `${ctx.alias}.${columnOf(field)}` : `(${container}->>'${safeKey(field.apiName)}')::uuid`;
    if (rest.length === 0) return { sql: `(${idExpr})::text`, type: 'text' };
    const target = field.relation?.targetObject ? ctx.defs.byApiName.get(field.relation.targetObject) : undefined;
    if (!target || field.type === 'MORPH_RELATION') return undefined;
    const seq = ctx.aliasSeq ?? { n: 0 };
    const a2 = `r${++seq.n}`;
    const inner = resolveColumn({ ...ctx, object: target, alias: a2, depth: depth + 1, aliasSeq: seq }, rest);
    if (!inner) return undefined;
    const src = rowSource(target);
    return {
      sql: `(SELECT ${inner.sql} FROM ${src.from} ${a2} WHERE ${a2}.id = ${idExpr} AND ${src.where(a2, ctx.sink)} LIMIT 1)`,
      type: inner.type,
    };
  }

  if (field.type === 'FORMULA') {
    if (rest.length) return undefined;
    const rt = formulaResultType(field);
    if (field.settings.stored === true) {
      if (!rt) return undefined;
      return { sql: castJson(container, safeKey(field.apiName), rt), type: rt };
    }
    if (field.settings.rollup) return rollupCompiler?.({ ...ctx, depth: depth + 1 }, field);
    return compileFormulaField(ctx, field, depth + 1);
  }

  // composite sub-field (e.g. amount.amountMinor, name.firstName)
  const subs = COMPOSITE_SUBFIELDS[field.type as FieldType];
  const colExpr = onTable ? `${ctx.alias}.${columnOf(field)}` : `${container}->'${safeKey(field.apiName)}'`;
  if (rest.length === 1 && subs && subs[rest[0]!]) {
    const kind = subs[rest[0]!];
    if (kind === 'json') return undefined;
    const raw = `(${colExpr}->>'${safeKey(rest[0]!)}')`;
    return kind === 'numeric'
      ? { sql: `${raw}::numeric`, type: 'number' }
      : kind === 'boolean' ? { sql: `${raw}::boolean`, type: 'boolean' } : { sql: raw, type: 'text' };
  }
  if (rest.length) return undefined;

  const type = exprTypeOfField(field.type);
  if (!type) return undefined;
  if (onTable) {
    const col = `${ctx.alias}.${columnOf(field)}`;
    return { sql: type === 'number' && field.type === 'NUMERIC' ? `(${col})::numeric` : `(${col})`, type };
  }
  return { sql: castJson(container, safeKey(field.apiName), type), type };
}

/** Compiles a query-time formula field (non-rollup) to a typed SQL fragment. */
export function compileFormulaField(ctx: ColumnCtx, field: FieldDef, depth = 0): { sql: string; type: ExprType } | undefined {
  const expression = field.settings.expression;
  if (typeof expression !== 'string') return undefined;
  const sub: ColumnCtx = { ...ctx, depth, aliasSeq: ctx.aliasSeq ?? { n: 0 } };
  const ast = parseExpression(expression);
  const noSink: ParamSink = { param: () => '$0' };
  const { type, types } = typecheck(ast, (p) => resolveColumn({ ...sub, sink: noSink, aliasSeq: { n: 0 } }, p)?.type);
  const sqlText = compileToSql(ast, { types, column: (p) => resolveColumn(sub, p)?.sql, param: ctx.sink.param });
  return { sql: `(${sqlText})`, type: field.settings.resultType ? (formulaResultType(field) ?? type) : type };
}

export { safeTable };
