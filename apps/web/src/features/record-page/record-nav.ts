import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'next/navigation';
import { api, getTenant } from '@/lib/api';
import type { ListResponse, RecordRow } from '@/lib/contracts';
import { qk } from '@/lib/query-client';
import { createStore } from '@/shell/registry/store';
import { sortParam, useViews } from '@/features/views/data';
import { decodeFilter } from '@/features/views/model';

/**
 * Prev/next through "the current view". Whoever renders a record list (S2's views) calls `setRecordNavContext`
 * with the ordered ids it is showing; the record page then steps through exactly that list. The list also puts the saved
 * view (and any unsaved filter) in the record's URL (`?view=<id>&filter=<encoded>`), so a reload or a shared link keeps the
 * position: the page then asks the API for the view's records itself. Without a context the page falls back to the
 * object's default list order and shows no "in <view>" label.
 */
export type NavView = { id: string; name: string };
type Ctx = { object: string; ids: string[]; total?: number; view?: NavView } | null;
const store = createStore<Ctx>(null);

export const setRecordNavContext = (object: string, ids: string[], total?: number, view?: NavView) => store.set({ object, ids, total, view });
export const clearRecordNavContext = () => store.set(null);

/** Pure: neighbours of `id` in `ids`. */
export function neighbours(ids: string[], id: string): { prev: string | null; next: string | null; index: number; total: number } {
  const i = ids.indexOf(id);
  if (i < 0) return { prev: null, next: null, index: -1, total: ids.length };
  return { prev: ids[i - 1] ?? null, next: ids[i + 1] ?? null, index: i, total: ids.length };
}

/** Pure: the query string a list puts on a record link so the record page knows the view it came from. */
export function viewQuery(view: { id: string } | null | undefined, filter?: string | null): string {
  if (!view) return '';
  const p = new URLSearchParams({ view: view.id });
  if (filter) p.set('filter', filter);
  return `?${p.toString()}`;
}

/** The view named in the URL (id and name) and the query string to carry on links to neighbouring records. */
export function useRecordNavView(object: string): { view: NavView | null; carry: string } {
  const search = useSearchParams();
  const ctx = store.use();
  const viewId = search.get('view');
  const filter = search.get('filter');
  const views = useViews(object, !!viewId);
  if (!viewId) return { view: null, carry: '' };
  const name = views.data?.find((v) => v.id === viewId)?.name ?? (ctx?.object === object && ctx.view?.id === viewId ? ctx.view.name : null);
  return { view: name ? { id: viewId, name } : null, carry: viewQuery({ id: viewId }, filter) };
}

export function useRecordNeighbours(object: string, id: string) {
  const ctx = store.use();
  const search = useSearchParams();
  const { view, carry } = useRecordNavView(object);
  const fromList = ctx && ctx.object === object && ctx.ids.includes(id) && (!view || ctx.view?.id === view.id) ? ctx : null;
  const viewDef = useViews(object, !!view).data?.find((v) => v.id === view?.id);
  const urlFilter = decodeFilter(search.get('filter'));
  const byView = useQuery({
    queryKey: qk(getTenant(), 'records', object, 'nav-view', view?.id, search.get('filter')),
    enabled: !fromList && !!viewDef,
    staleTime: 60_000,
    queryFn: async () => {
      const r = await api.post<ListResponse<RecordRow>>(`/records/${object}/query`, { filter: urlFilter ?? viewDef!.filter, sort: sortParam(viewDef!.sorts), limit: 200 });
      return { ids: r.data.map((x) => x.id), total: r.totalCount };
    },
  });
  const fallback = useQuery({
    queryKey: qk(getTenant(), 'records', object, 'nav-fallback'),
    enabled: !fromList && !(view && viewDef),
    staleTime: 60_000,
    queryFn: async () => (await api.get<ListResponse<RecordRow>>(`/records/${object}`, { query: { limit: 200 } })).data.map((r) => r.id),
  });
  const ids = fromList?.ids ?? byView.data?.ids ?? fallback.data ?? [];
  const n = neighbours(ids, id);
  // The view may hold more records than are loaded; report its real size ("3 of 120").
  const known = fromList?.total ?? byView.data?.total;
  const out = known && known > n.total ? { ...n, total: known } : n;
  // The label only makes sense when the position is known and came from the view named in the URL.
  const inView = view && n.index >= 0 && (fromList || byView.data) ? view : null;
  return { ...out, view: inView, carry };
}
