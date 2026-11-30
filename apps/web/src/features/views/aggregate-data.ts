import { api, ApiError } from '@/lib/api';
import type { Filter, ItemResponse } from '@/lib/contracts';
import type { ChartResult } from './data';

export type AggSpec = { op: string; field?: string };
export type AggGroup = { field: string; granularity?: string };
/** One result row: `key` is the raw group value (null for the ungrouped total or an empty group). */
export type AggRow = { key: string | null; values: (number | null)[] };

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
};

/**
 * Aggregates records on the server. Uses the native `POST /records/:object/aggregate`; when it rejects an operation it
 * does not know yet (the extended ops such as countUnique / percentEmpty) it falls back to `/charts/data`, which supports them all.
 * TODO(A1): drop the fallback once the records API supports the extended ops.
 */
export async function aggregateRecords(object: string, q: { filter?: Filter; groupBy?: AggGroup; aggregates: AggSpec[] }): Promise<AggRow[]> {
  try {
    const body = { filter: q.filter, groupBy: q.groupBy ? [q.groupBy] : [], aggregates: q.aggregates.map((a, i) => ({ op: a.op, field: a.field, alias: `a${i}` })) };
    const res = await api.post<ItemResponse<{ group: Record<string, unknown>; values: Record<string, unknown> }[]>>(`/records/${object}/aggregate`, body);
    return res.data.map((r) => {
      const g = Object.values(r.group ?? {})[0];
      return { key: g === null || g === undefined ? null : String(g), values: q.aggregates.map((_, i) => num(r.values[`a${i}`])) };
    });
  } catch (e) {
    if (!(e instanceof ApiError) || !e.isValidation) throw e;
  }
  const merged = new Map<string, AggRow>();
  for (const [i, a] of q.aggregates.entries()) {
    const res = await api.post<ItemResponse<ChartResult>>('/charts/data', { object, filter: q.filter, aggregate: { op: a.op, field: a.field }, groupBy: q.groupBy });
    for (const p of res.data.points) {
      const key = q.groupBy ? p.key : '';
      const row = merged.get(key) ?? { key: q.groupBy ? (p.key === '' ? null : p.key) : null, values: q.aggregates.map(() => null) };
      row.values[i] = p.value;
      merged.set(key, row);
    }
  }
  return [...merged.values()];
}
