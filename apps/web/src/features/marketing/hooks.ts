'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';

type Env<T> = { data: T };
type Page<T> = { data: T[] };

/** GET a marketing endpoint (`{ data }` envelope) under the tenant's query key. */
export function useMk<T>(path: string | null, ...extra: unknown[]) {
  return useQuery({ queryKey: qk(getTenant(), 'marketing', path ?? '', ...extra), queryFn: async () => (await api.get<Env<T>>(path!)).data, enabled: !!path });
}

/** All records of a standard object (first page, newest first), for pickers and lists. */
export function useRecords<T = Record<string, unknown>>(object: string, limit = 100) {
  return useQuery({
    queryKey: qk(getTenant(), 'marketing', 'records', object, limit),
    queryFn: async () => (await api.get<Page<T & { id: string }>>(`/records/${object}`, { query: { limit, sort: 'createdAt:desc' } })).data,
  });
}

/** Mutation that refreshes every marketing query on success and toasts failures. */
export function useMkAction<V, R = unknown>(fn: (v: V) => Promise<R>, opts: { success?: string; onDone?: (r: R) => void } = {}) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: qk(getTenant(), 'marketing') });
      if (opts.success) notify.success(opts.success);
      opts.onDone?.(r);
    },
    onError: (e) => notify.error(e),
  });
}

export type IntegrationStatus = { consentConfigured: boolean; channelsConfigured: boolean };
