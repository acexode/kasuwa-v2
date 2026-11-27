'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';

/** GET a collection under the tenant's query key, namespaced per W4-8 area. */
export function useAdminList<T>(area: string, path: string, enabled = true) {
  return useQuery({ queryKey: qk(getTenant(), 'w48', area, path), enabled, queryFn: async () => (await api.get<{ data: T }>(path)).data });
}

/** Mutation that refreshes every query of the area and toasts failures. */
export function useAdminAction<V, R = unknown>(area: string, fn: (v: V) => Promise<R>, opts: { success?: string; onDone?: (r: R) => void } = {}) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: qk(getTenant(), 'w48', area) });
      if (opts.success) notify.success(opts.success);
      opts.onDone?.(r);
    },
    onError: (e) => notify.error(e),
  });
}
