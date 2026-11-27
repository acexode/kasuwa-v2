'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';

export type Money = { amountMinor: string; currencyCode: string };
export type Row = { id: string; [k: string]: unknown };
export type ListResp<T> = { data: T[]; pageInfo?: { endCursor: string | null; hasNextPage: boolean }; totalCount?: number };

/** Records of one object through the generic query endpoint (filters are the shared filter DSL). */
export function useRecords<T = Row>(object: string, body: { filter?: unknown; sort?: string; limit?: number } = {}) {
  return useQuery({
    queryKey: qk(getTenant(), 'commerce', 'records', object, body),
    queryFn: async () => (await api.post<ListResp<T>>(`/records/${object}/query`, { limit: 100, ...body })).data,
  });
}

export function useCommerceGet<T>(path: string, enabled = true) {
  return useQuery({ queryKey: qk(getTenant(), 'commerce', 'get', path), queryFn: async () => (await api.get<{ data: T }>(path)).data, enabled });
}

/** Mutation that refreshes every commerce query afterwards and toasts failures. */
export function useCommerceAction<V, R = unknown>(fn: (v: V) => Promise<R>, opts: { success?: string; onDone?: (r: R) => void } = {}) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: qk(getTenant(), 'commerce') });
      if (opts.success) notify.success(opts.success);
      opts.onDone?.(r);
    },
    onError: (e) => notify.error(e),
  });
}

/** Tag colour per status, shared by quotes, orders and invoices. */
export const STATUS_COLOR: Record<string, 'gray' | 'green' | 'amber' | 'red' | 'blue' | 'purple'> = {
  DRAFT: 'gray', IN_REVIEW: 'amber', APPROVED: 'blue', SENT: 'blue', ACCEPTED: 'green', REJECTED: 'red', EXPIRED: 'gray',
  ISSUED: 'blue', PARTIALLY_PAID: 'amber', PAID: 'green', VOID: 'gray', CONFIRMED: 'blue', FULFILLED: 'green', CANCELLED: 'gray',
  SUCCEEDED: 'green', PENDING: 'amber', FAILED: 'red', REFUNDED: 'purple', ACTIVE: 'blue',
};

export const num = (v: unknown): string => String(v ?? '');
