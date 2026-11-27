'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';

/** GET `{ data }` under the tenant-first contact-centre key. Pass `null` to disable. */
export function useGet<T>(path: string | null, opts: { refetchInterval?: number } = {}) {
  return useQuery({
    queryKey: qk(getTenant(), 'cc', path),
    enabled: path !== null,
    refetchInterval: opts.refetchInterval,
    queryFn: async () => (await api.get<{ data: T }>(path!)).data,
  });
}

/** Mutation that refreshes every contact-centre query and toasts failures. */
export function useAct<V, R = unknown>(fn: (v: V) => Promise<R>, opts: { success?: string; onDone?: (r: R) => void } = {}) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: qk(getTenant(), 'cc') });
      if (opts.success) notify.success(opts.success);
      opts.onDone?.(r);
    },
    onError: (e) => notify.error(e),
  });
}

export const post = <T,>(path: string, body?: unknown) => api.post<{ data: T }>(path, body).then((r) => r.data);
export const put = <T,>(path: string, body?: unknown) => api.put<{ data: T }>(path, body).then((r) => r.data);
export const patch = <T,>(path: string, body?: unknown) => api.patch<{ data: T }>(path, body).then((r) => r.data);

/** Field-level messages from a 422/400 problem, or an empty map. */
export function fieldErrors(e: unknown): Record<string, string> {
  return e && typeof e === 'object' && 'fieldErrors' in e ? ((e as { fieldErrors: Record<string, string> }).fieldErrors ?? {}) : {};
}

export type Page<T> = { data: T[] };
