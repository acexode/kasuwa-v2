'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';

export type ListResp<T> = { data: T[] };

/** GET a collection under the current tenant's query key. */
export function useList<T>(path: string, ...extra: unknown[]) {
  return useQuery({ queryKey: qk(getTenant(), 'mail', path, ...extra), queryFn: async () => (await api.get<ListResp<T>>(path)).data });
}

/** Mutation that invalidates every mail query on success and toasts failures. */
export function useAction<V, R = unknown>(fn: (v: V) => Promise<R>, opts: { success?: string; onDone?: (r: R) => void } = {}) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: qk(getTenant(), 'mail') });
      if (opts.success) notify.success(opts.success);
      opts.onDone?.(r);
    },
    onError: (e) => notify.error(e),
  });
}
