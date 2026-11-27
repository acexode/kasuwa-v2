import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, getTenant } from '@/lib/api';
import type { ItemResponse } from '@/lib/contracts';
import { qk } from '@/lib/query-client';
import { toInput, type Layout } from './types';

export type RecordType = { id: string; apiName: string; label: string; isDefault?: boolean; isActive?: boolean };

/** Record types of an object (empty for objects without any). */
export function useRecordTypes(objectId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: qk(getTenant(), 'metadata', 'record-types', objectId),
    enabled: !!objectId && enabled,
    queryFn: async () => (await api.get<ItemResponse<RecordType[]>>(`/metadata/objects/${objectId}/record-types`)).data,
    staleTime: 60_000,
  });
}

/** The record page layout the current viewer should see for an object (and the record's type, when it has one). */
export function useResolvedLayout(objectId: string | undefined, recordTypeId?: string | null, enabled = true) {
  return useQuery({
    queryKey: qk(getTenant(), 'layouts', 'resolve', objectId, recordTypeId ?? 'any'),
    enabled: !!objectId && enabled,
    queryFn: async () => {
      const res = await api.get<ItemResponse<Layout | null>>('/layouts/resolve', { query: { objectId, type: 'RECORD_PAGE', recordTypeId: recordTypeId ?? undefined } });
      return res.data;
    },
    staleTime: 60_000,
  });
}

export function useSaveLayout() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (layout: Layout): Promise<Layout> => {
      const body = toInput(layout);
      // Default layouts are shared; editing one forks a copy so other roles keep theirs.
      if (layout.isDefault) {
        return (await api.post<ItemResponse<Layout>>('/layouts', { ...body, name: `${layout.name} (custom)` })).data;
      }
      return (await api.put<ItemResponse<Layout>>(`/layouts/${layout.id}`, body)).data;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: qk(getTenant(), 'layouts') }),
  });
}
