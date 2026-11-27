import { FILTER_KEYWORDS, type Filter } from '@kasuwa/shared';
import { ExprError, type ExprType } from './expr';
import { resolveColumn, type ColumnCtx } from './field-sql';

const CAST: Record<ExprType, string> = {
  number: 'numeric', text: 'text', boolean: 'boolean', date: 'date', datetime: 'timestamptz', money: 'jsonb',
  null: 'text', any: 'text',
};

/**
 * Minimal Filter-DSL to SQL compiler for server-internal use (rollup filters, dedup candidates).
 * Record listing filters are compiled by the records engine; this covers the same operators on scalar fields.
 */
export function filterToSql(ctx: ColumnCtx, filter: Filter, depth = 0): string {
  if (depth > 8) throw new ExprError('Filter too deep');
  const parts: string[] = [];
  for (const [key, value] of Object.entries(filter as Record<string, unknown>)) {
    if (value === undefined) continue;
    if (key === 'and' || key === 'or') {
      const subs = (value as Filter[]).map((f) => filterToSql(ctx, f, depth + 1));
      if (subs.length) parts.push(`(${subs.join(key === 'and' ? ' AND ' : ' OR ')})`);
    } else if (key === 'not') {
      parts.push(`(NOT ${filterToSql(ctx, value as Filter, depth + 1)})`);
    } else {
      if ((FILTER_KEYWORDS as readonly string[]).includes(key)) continue;
      const col = resolveColumn(ctx, key.split('.'));
      if (!col) throw new ExprError(`Unknown filter field '${key}'`);
      for (const [op, operand] of Object.entries(value as Record<string, unknown>)) {
        parts.push(opSql(ctx, col.sql, col.type, op, operand));
      }
    }
  }
  return parts.length ? parts.join(' AND ') : 'TRUE';
}

function opSql(ctx: ColumnCtx, col: string, type: ExprType, op: string, v: unknown): string {
  const p = (x: unknown) => `${ctx.sink.param(x)}::${CAST[type]}`;
  const like = (x: string) => x.replace(/[\\%_]/g, (c) => `\\${c}`);
  switch (op) {
    case 'eq': return v === null ? `${col} IS NULL` : `${col} = ${p(v)}`;
    case 'neq': return v === null ? `${col} IS NOT NULL` : `${col} IS DISTINCT FROM ${p(v)}`;
    case 'gt': return `${col} > ${p(v)}`;
    case 'gte': return `${col} >= ${p(v)}`;
    case 'lt': return `${col} < ${p(v)}`;
    case 'lte': return `${col} <= ${p(v)}`;
    case 'in': return `${col} = ANY(${ctx.sink.param(v)}::${CAST[type]}[])`;
    case 'nin': return `${col} <> ALL(${ctx.sink.param(v)}::${CAST[type]}[])`;
    case 'contains': return `${col} ILIKE ${ctx.sink.param(`%${like(String(v))}%`)}`;
    case 'notContains': return `${col} NOT ILIKE ${ctx.sink.param(`%${like(String(v))}%`)}`;
    case 'startsWith': return `${col} ILIKE ${ctx.sink.param(`${like(String(v))}%`)}`;
    case 'isEmpty': return type === 'text' ? `coalesce(${col}, '') = ''` : `${col} IS NULL`;
    case 'isNotEmpty': return type === 'text' ? `coalesce(${col}, '') <> ''` : `${col} IS NOT NULL`;
    case 'between': {
      const [a, b] = v as unknown[];
      return `${col} BETWEEN ${p(a)} AND ${p(b)}`;
    }
    default: throw new ExprError(`Unsupported filter operator '${op}'`);
  }
}
