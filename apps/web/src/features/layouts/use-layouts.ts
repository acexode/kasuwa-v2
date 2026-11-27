import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, getTenant } from '@/lib/api';
import type { ItemResponse } from '@/lib/contracts';
import { qk } from '@/lib/query-client';
import { toInput, type Layout } from './types';

/** The record page layout the current viewer should see for an object. */
export function useResolvedLayout(objectId: string | undefined, record?: unknown) {
  return useQuery({
    queryKey: qk(getTenant(), 'layouts', 'resolve', objectId, record === undefined ? 'static' : 'rec'),
    enabled: !!objectId,
    queryFn: async () => {
      const res = await api.get<ItemResponse<Layout | null>>('/layouts/resolve', { query: { objectId, type: 'RECORD_PAGE' } });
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
