import { useQuery } from '@tanstack/react-query';
import { api, getTenant } from '@/lib/api';
import type { ListResponse, RecordRow } from '@/lib/contracts';
import { qk } from '@/lib/query-client';
import { createStore } from '@/shell/registry/store';

/**
 * Prev/next through "the current view". Whoever renders a record list (S2's views) calls `setRecordNavContext`
 * with the ordered ids it is showing; the record page then steps through exactly that list. Without a context the
 * page falls back to the object's default list order.
 */
type Ctx = { object: string; ids: string[]; total?: number } | null;
const store = createStore<Ctx>(null);

export const setRecordNavContext = (object: string, ids: string[], total?: number) => store.set({ object, ids, total });
export const clearRecordNavContext = () => store.set(null);

/** Pure: neighbours of `id` in `ids`. */
export function neighbours(ids: string[], id: string): { prev: string | null; next: string | null; index: number; total: number } {
  const i = ids.indexOf(id);
  if (i < 0) return { prev: null, next: null, index: -1, total: ids.length };
  return { prev: ids[i - 1] ?? null, next: ids[i + 1] ?? null, index: i, total: ids.length };
}

export function useRecordNeighbours(object: string, id: string) {
  const ctx = store.use();
  const fromView = ctx && ctx.object === object && ctx.ids.includes(id) ? ctx.ids : null;
  const fallback = useQuery({
    queryKey: qk(getTenant(), 'records', object, 'nav-fallback'),
    enabled: !fromView,
    staleTime: 60_000,
    queryFn: async () => (await api.get<ListResponse<RecordRow>>(`/records/${object}`, { query: { limit: 200 } })).data.map((r) => r.id),
  });
  const ids = fromView ?? fallback.data ?? [];
  const n = neighbours(ids, id);
  // The view may hold more records than are loaded; report its real size ("3 of 120").
  return fromView && ctx?.total && ctx.total > n.total ? { ...n, total: ctx.total } : n;
}
