import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, getTenant } from '@/lib/api';
import type { ItemResponse, RecordRow } from '@/lib/contracts';
import { qk } from '@/lib/query-client';

/** PATCH one or more fields; sends If-Match so a concurrent edit surfaces as a 412 instead of silently winning. */
export function useRecordUpdate(object: string, id: string) {
  const qc = useQueryClient();
  const key = qk(getTenant(), 'records', object, id);
  return useMutation({
    mutationFn: async (patch: Record<string, unknown>) => {
      const current = qc.getQueryData<RecordRow>(key);
      return (await api.patch<ItemResponse<RecordRow>>(`/records/${object}/${id}`, patch, { ifMatch: current?.updatedAt })).data;
    },
    onMutate: async (patch) => {
      await qc.cancelQueries({ queryKey: key });
      const prev = qc.getQueryData<RecordRow>(key);
      if (prev) qc.setQueryData<RecordRow>(key, { ...prev, ...patch });
      return { prev };
    },
    onError: (_e, _p, ctx) => {
      if (ctx?.prev) qc.setQueryData(key, ctx.prev);
    },
    onSuccess: (rec) => {
      qc.setQueryData(key, rec);
      // The timeline shows the change; lists show the new value.
      void qc.invalidateQueries({ queryKey: qk(getTenant(), 'timeline', object, id) });
      void qc.invalidateQueries({ queryKey: qk(getTenant(), 'records', object, 'list') });
    },
  });
}
