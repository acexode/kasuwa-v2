'use client';

import { useInfiniteQuery, useMutation, useQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { useEffect } from 'react';
import { api, getAccessToken, getTenant } from '@/lib/api';
import type { Filter, ItemResponse, ListResponse, RecordRow } from '@/lib/contracts';
import { qk } from '@/lib/query-client';
import { aggregateRecords } from './aggregate-data';
import type { SortSpec, ViewDto } from './model';

export const PAGE_SIZE = 100;
export const sortParam = (sorts: SortSpec[] | undefined): string | undefined =>
  sorts?.length ? sorts.map((s) => `${s.field}:${s.dir}`).join(',') : undefined;

// ---- views ----
const viewsKey = (object: string) => qk(getTenant(), 'views', object);

export function useViews(object: string, enabled = true) {
  return useQuery({ queryKey: viewsKey(object), enabled, queryFn: async () => (await api.get<ListResponse<ViewDto>>('/views', { query: { object } })).data });
}

export function useViewMutations(object: string) {
  const qc = useQueryClient();
  const inval = () => qc.invalidateQueries({ queryKey: viewsKey(object) });
  return {
    create: useMutation({ mutationFn: async (body: Record<string, unknown>) => (await api.post<ItemResponse<ViewDto>>('/views', body)).data, onSuccess: inval }),
    update: useMutation({ mutationFn: async ({ id, ...body }: { id: string } & Record<string, unknown>) => (await api.patch<ItemResponse<ViewDto>>(`/views/${id}`, body)).data, onSuccess: inval }),
    duplicate: useMutation({ mutationFn: async (id: string) => (await api.post<ItemResponse<ViewDto>>(`/views/${id}/duplicate`)).data, onSuccess: inval }),
    remove: useMutation({ mutationFn: (id: string) => api.delete(`/views/${id}`), onSuccess: inval }),
    reorder: useMutation({ mutationFn: (ids: string[]) => api.post('/views/reorder', { ids }), onSuccess: inval }),
  };
}

// ---- records ----
export type RecordQueryParams = { filter?: Filter; sort?: SortSpec[]; limit?: number; /** Trash view: include soft-deleted records. */ withDeleted?: boolean };
export const recordsKey = (object: string, p: RecordQueryParams) => qk(getTenant(), 'records', object, 'list', p);

export function useRecordList(object: string, params: RecordQueryParams, enabled = true) {
  return useInfiniteQuery({
    queryKey: recordsKey(object, params),
    enabled,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      api.post<ListResponse<RecordRow>>(`/records/${object}/query`, { filter: params.filter, sort: sortParam(params.sort), cursor: pageParam, limit: params.limit ?? PAGE_SIZE, ...(params.withDeleted ? { withDeleted: true } : {}) }),
    getNextPageParam: (last) => (last.pageInfo.hasNextPage ? (last.pageInfo.endCursor ?? undefined) : undefined),
  });
}

export const flattenPages = (data: InfiniteData<ListResponse<RecordRow>> | undefined): RecordRow[] => data?.pages.flatMap((p) => p.data) ?? [];

/** Optimistic single-field edit: updates every cached list immediately, rolls back on error. */
export function usePatchRecord(object: string) {
  const qc = useQueryClient();
  const prefix = qk(getTenant(), 'records', object);
  return useMutation({
    mutationFn: async ({ id, patch, updatedAt }: { id: string; patch: Record<string, unknown>; updatedAt?: string }) =>
      (await api.patch<ItemResponse<RecordRow>>(`/records/${object}/${id}`, patch, { ifMatch: updatedAt })).data,
    onMutate: async ({ id, patch }) => {
      await qc.cancelQueries({ queryKey: prefix });
      const snapshots = qc.getQueriesData<InfiniteData<ListResponse<RecordRow>>>({ queryKey: prefix });
      for (const [key] of snapshots) {
        qc.setQueryData<InfiniteData<ListResponse<RecordRow>>>(key, (d) => d && { ...d, pages: d.pages.map((p) => ({ ...p, data: p.data.map((r) => (r.id === id ? { ...r, ...patch } : r)) })) });
      }
      return { snapshots };
    },
    onError: (_e, _v, ctx) => ctx?.snapshots.forEach(([key, data]) => qc.setQueryData(key, data)),
    onSuccess: (rec) => {
      // Take the server's version (new updatedAt) so the next edit's If-Match is current.
      qc.setQueriesData<InfiniteData<ListResponse<RecordRow>>>({ queryKey: prefix }, (d) => d && { ...d, pages: d.pages.map((p) => ({ ...p, data: p.data.map((r) => (r.id === rec.id ? { ...r, ...rec } : r)) })) });
    },
  });
}

export type BulkResult = { matched: number; succeeded: number; failed: { id: string; error: string }[] };
export function useBulk(object: string) {
  const qc = useQueryClient();
  const inval = () => qc.invalidateQueries({ queryKey: qk(getTenant(), 'records', object) });
  type Target = { ids?: string[]; filter?: Filter };
  return {
    update: useMutation({ mutationFn: async (v: Target & { set: Record<string, unknown> }) => (await api.post<ItemResponse<BulkResult>>(`/bulk/${object}/update`, v)).data, onSuccess: inval }),
    remove: useMutation({ mutationFn: async (v: Target) => (await api.post<ItemResponse<BulkResult>>(`/bulk/${object}/delete`, v)).data, onSuccess: inval }),
    restore: useMutation({ mutationFn: async (ids: string[]) => (await api.post<ItemResponse<BulkResult>>(`/bulk/${object}/restore`, { ids })).data, onSuccess: inval }),
  };
}

export type ChartPoint = { key: string; label: string; value: number | null; series?: Record<string, number | null> };
export type ChartResult = { points: ChartPoint[]; seriesKeys: string[]; meta: { object: string; valueType: 'NUMBER' | 'CURRENCY' | 'PERCENT'; totalRows: number; truncated: boolean } };

/** Server-computed aggregate (all ops, incl. countEmpty/percentEmpty...) for column footers. */
export function useAggregate(object: string, filter: Filter | undefined, op: string | null | undefined, field: string) {
  return useQuery({
    queryKey: qk(getTenant(), 'records', object, 'agg', op, field, filter),
    enabled: !!op,
    queryFn: async () => (await aggregateRecords(object, { filter, aggregates: [{ op: op!, field }] }))[0]?.values[0] ?? null,
  });
}

export type ColumnTotals = Map<string | null, { count: number; total: number | null }>;

/** Per-column record count and aggregate, computed on the server over ALL matching records (not just the loaded page). */
export function useColumnAggregates(object: string, filter: Filter | undefined, groupField: string | undefined, agg: { op: string; field?: string } | undefined) {
  return useQuery({
    queryKey: qk(getTenant(), 'records', object, 'agg-columns', groupField, agg, filter),
    enabled: !!groupField,
    queryFn: async (): Promise<ColumnTotals> => {
      const aggregates = [{ op: 'count' }, ...(agg?.field ? [{ op: agg.op, field: agg.field }] : [])];
      const rows = await aggregateRecords(object, { filter, groupBy: { field: groupField! }, aggregates });
      return new Map(rows.map((r) => [r.key, { count: r.values[0] ?? 0, total: r.values[1] ?? null }]));
    },
  });
}

// ---- realtime ----
/** Refreshes cached lists when another user changes records of this object (SSE; EventSource cannot send headers, so the token rides in the query). */
export function useRealtimeRecords(object: string) {
  const qc = useQueryClient();
  const tenant = getTenant();
  useEffect(() => {
    const token = getAccessToken();
    if (!tenant || !token || typeof EventSource === 'undefined') return;
    const es = new EventSource(`/api/v1/events/stream?access_token=${encodeURIComponent(token)}&tenant=${encodeURIComponent(tenant)}`);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onEvent = (ev: MessageEvent) => {
      try {
        if ((JSON.parse(ev.data as string) as { object?: string }).object !== object) return;
      } catch {
        return;
      }
      clearTimeout(timer);
      // Debounced: a burst (bulk update, import) triggers one refetch.
      timer = setTimeout(() => void qc.invalidateQueries({ queryKey: qk(tenant, 'records', object) }), 400);
    };
    for (const t of ['record.created', 'record.updated', 'record.deleted', 'record.restored', 'record.destroyed']) es.addEventListener(t, onEvent);
    return () => {
      clearTimeout(timer);
      es.close();
    };
  }, [object, tenant, qc]);
}

