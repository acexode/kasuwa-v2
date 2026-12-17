'use client';

import { useQuery } from '@tanstack/react-query';
import { api, getTenant } from '@/lib/api';
import type { Filter } from '@/lib/contracts';
import { qk } from '@/lib/query-client';
import { sales } from '@/features/sales/api';
import type { ColumnTotals } from './data';
import { flatConditions } from './filter-builder';
import { newId, toFilter, type Condition } from './model';

// ---- data ----

export function usePipelines() {
  return useQuery({ queryKey: qk(getTenant(), 'sales', 'pipelines'), staleTime: 60_000, queryFn: () => sales.pipelines() });
}

type FxRow = { date: string; base: string; quote: string; rate: number; source: string };

/** Latest rate for 1 USD in the workspace currency (e.g. 1540 NGN), or null when none is stored. */
export function useUsdRate(quote: string, enabled: boolean) {
  return useQuery({
    queryKey: qk(getTenant(), 'fx', 'USD', quote),
    enabled: enabled && quote !== 'USD',
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const r = await api.get<{ data: FxRow[] }>('/fx/rates', { query: { base: 'USD', quote } });
      return [...r.data].sort((a, b) => b.date.localeCompare(a.date))[0] ?? null;
    },
  });
}

// ---- pure helpers (exported for tests) ----

export type StageInfo = { value: string; probability: number; won: boolean; lost: boolean };

/** Open pipeline, weighted pipeline, won total and open-deal count from per-stage totals (amounts in minor units). */
export function dealSummary(totals: ColumnTotals | undefined, stages: StageInfo[]): { open: number; weighted: number; won: number; openCount: number } {
  let open = 0, weighted = 0, won = 0, openCount = 0;
  for (const s of stages) {
    const t = totals?.get(s.value);
    if (!t) continue;
    if (s.won) won += t.total ?? 0;
    else if (!s.lost) {
      open += t.total ?? 0;
      weighted += ((t.total ?? 0) * s.probability) / 100;
      openCount += t.count;
    }
  }
  return { open, weighted, won, openCount };
}

/** The pipeline a filter pins the board to, if any (a flat `pipelineId in [id]` condition). */
export function pinnedPipeline(f: Filter | undefined): string | null {
  const c = flatConditions(f)?.find((x) => x.field === 'pipelineId');
  return c && Array.isArray(c.value) && c.value.length === 1 ? String(c.value[0]) : c && typeof c.value === 'string' && c.value ? c.value : null;
}

/** The same filter with the pipeline pinned to `id` (or released when null); every other condition is kept. */
export function withPipeline(f: Filter | undefined, id: string | null): Filter {
  const rest = (flatConditions(f) ?? []).filter((c) => c.field !== 'pipelineId');
  const next: Condition[] = id ? [...rest, { kind: 'cond', id: newId(), field: 'pipelineId', op: 'in', value: [id] }] : rest;
  return toFilter({ kind: 'group', id: 'r', op: 'and', children: next });
}

/** Members whose avatar is on the owner row, and the filter after toggling one. */
export function ownerSelection(f: Filter | undefined, field: string): string[] {
  const c = flatConditions(f)?.find((x) => x.field === field);
  return c && Array.isArray(c.value) ? c.value.map(String) : [];
}
export function withOwners(f: Filter | undefined, field: string, ids: string[]): Filter {
  const rest = (flatConditions(f) ?? []).filter((c) => c.field !== field);
  const next: Condition[] = ids.length ? [...rest, { kind: 'cond', id: newId(), field, op: 'in', value: ids }] : rest;
  return toFilter({ kind: 'group', id: 'r', op: 'and', children: next });
}
