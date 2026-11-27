import { z } from 'zod';
import { FilterSchema } from '@kasuwa/shared';
import { AGGREGATE_OPS, DATE_GRANULARITIES } from './aggregate';

const Group = z.object({ field: z.string().min(1), granularity: z.enum(DATE_GRANULARITIES).optional() });
const Ident = z.string().regex(/^[A-Za-z][A-Za-z0-9]*$/, 'letters and digits only');

export const MAX_JOINS = 3;

/**
 * A cross-object report: one primary object plus up to three equality joins. Every joined row is nested under its
 * `alias`, so columns, groupings and aggregates address `alias.field` (e.g. `company.address.state`).
 * `left` is a field of the primary object (or of an earlier alias, written `alias.field`), `right` a field of the joined object.
 * A one-to-many join (company to its opportunities: left `id`, right `companyId`) repeats the primary row per match.
 */
export const JoinedReportDefSchema = z.object({
  primary: z.object({ object: Ident, filter: FilterSchema.optional() }),
  joins: z.array(z.object({
    alias: Ident,
    object: Ident,
    left: z.string().min(1),
    right: z.string().min(1).default('id'),
    kind: z.enum(['INNER', 'LEFT']).default('LEFT'),
    filter: FilterSchema.optional(),
  })).max(MAX_JOINS).default([]),
  type: z.enum(['TABULAR', 'SUMMARY', 'MATRIX']).default('TABULAR'),
  columns: z.array(z.string()).max(50).default([]),
  groupings: z.object({ rows: z.array(Group).max(2).default([]), columns: z.array(Group).max(1).default([]) }).default({ rows: [], columns: [] }),
  aggregates: z.array(z.object({ op: z.enum(AGGREGATE_OPS), field: z.string().optional(), label: z.string().optional() })).max(10).default([]),
});
export type JoinedReportDef = z.infer<typeof JoinedReportDefSchema>;

export const JoinedReportBodySchema = z.object({ name: z.string().trim().min(1).max(200), definition: JoinedReportDefSchema });

export type Row = Record<string, unknown>;

const get = (row: Row, path: string): unknown => path.split('.').reduce<unknown>((cur, k) => (cur && typeof cur === 'object' ? (cur as Row)[k] : undefined), row);

/** Distinct, non-empty values of the left key across the current rows. */
export function leftKeys(rows: Row[], left: string): string[] {
  const seen = new Set<string>();
  for (const r of rows) {
    const v = get(r, left);
    if (v !== null && v !== undefined && v !== '') seen.add(String(v));
  }
  return [...seen];
}

/** Hash join of the running rows with the matches of one join. Rows are nested under `alias`. */
export function applyJoin(rows: Row[], matches: Row[], join: { alias: string; left: string; right: string; kind: 'INNER' | 'LEFT' }): Row[] {
  const index = new Map<string, Row[]>();
  for (const m of matches) {
    const k = get(m, join.right);
    if (k === null || k === undefined) continue;
    const list = index.get(String(k)) ?? [];
    list.push(m);
    index.set(String(k), list);
  }
  const out: Row[] = [];
  for (const r of rows) {
    const k = get(r, join.left);
    const hits = k === null || k === undefined ? [] : index.get(String(k)) ?? [];
    if (!hits.length) {
      if (join.kind === 'LEFT') out.push({ ...r, [join.alias]: null });
      continue;
    }
    for (const h of hits) out.push({ ...r, [join.alias]: h });
  }
  return out;
}

export function duplicateAliases(def: JoinedReportDef): string[] {
  const seen = new Set<string>(['id']);
  const dup: string[] = [];
  for (const j of def.joins) {
    if (seen.has(j.alias)) dup.push(j.alias);
    seen.add(j.alias);
  }
  return dup;
}
