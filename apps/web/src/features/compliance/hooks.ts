'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';

/** GET `{ data }` under the tenant's compliance query key. */
export function useData<T>(path: string, enabled = true) {
  return useQuery({ queryKey: qk(getTenant(), 'compliance', path), enabled, queryFn: async () => (await api.get<{ data: T }>(path)).data });
}

/** GET a list that also carries `totalCount` (DND). */
export function usePaged<T>(path: string) {
  return useQuery({ queryKey: qk(getTenant(), 'compliance', path), queryFn: async () => api.get<{ data: T[]; totalCount: number }>(path) });
}

/** Mutation that refreshes every compliance query and toasts failures. */
export function useDo<V, R = unknown>(fn: (v: V) => Promise<R>, opts: { success?: string; onDone?: (r: R) => void } = {}) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: qk(getTenant(), 'compliance') });
      if (opts.success) notify.success(opts.success);
      opts.onDone?.(r);
    },
    onError: (e) => notify.error(e),
  });
}
