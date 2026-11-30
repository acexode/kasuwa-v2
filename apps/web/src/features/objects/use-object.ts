import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { api, getTenant } from '@/lib/api';
import type { FieldMetadata, ItemResponse, ListResponse, ObjectMetadata, RecordRow } from '@/lib/contracts';
import { qk } from '@/lib/query-client';
import { loadTranslations, localizeObjects } from './translate-meta';

// PLACEHOLDER data hooks (wave 2 / S2 replaces these with the real view engine).

/** Query options for one object's metadata; shared so non-React code (title batching) hits the same cache entry. */
export const objectMetaOptions = (object: string) => ({
  queryKey: qk(getTenant(), 'metadata', 'object', object),
  queryFn: async () => {
    const objs = await api.get<ListResponse<ObjectMetadata>>('/metadata/objects');
    const meta = objs.data.find((o) => o.apiName === object);
    if (!meta) return null;
    const fields = meta.fields ?? (await api.get<ListResponse<FieldMetadata>>(`/metadata/objects/${meta.id}/fields`)).data;
    const [localized] = localizeObjects([{ ...meta, fields }], await loadTranslations());
    return { ...meta, ...localized!, fields: (localized!.fields ?? fields).filter((f) => f.isActive).sort((a, b) => a.position - b.position) };
  },
  staleTime: 5 * 60_000,
});

export function useObjectMeta(object: string) {
  return useQuery(objectMetaOptions(object));
}

export function useRecords(object: string) {
  return useInfiniteQuery({
    queryKey: qk(getTenant(), 'records', object, 'list'),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => api.get<ListResponse<RecordRow>>(`/records/${object}`, { query: { limit: 50, cursor: pageParam } }),
    getNextPageParam: (last) => (last.pageInfo.hasNextPage ? (last.pageInfo.endCursor ?? undefined) : undefined),
  });
}

export function useRecord(object: string, id: string) {
  return useQuery({
    queryKey: qk(getTenant(), 'records', object, id),
    queryFn: async () => (await api.get<ItemResponse<RecordRow>>(`/records/${object}/${id}`, { query: { withDeleted: true } })).data,
  });
}
