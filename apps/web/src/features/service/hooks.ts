'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';

/** GET `{ data }` under the current tenant's service query key. */
export function useServiceQuery<T>(path: string | null, ...extra: unknown[]) {
  return useQuery({
    queryKey: qk(getTenant(), 'service', path ?? '', ...extra),
    queryFn: async () => (await api.get<{ data: T }>(path!)).data,
    enabled: path !== null,
  });
}

/** Mutation that refreshes every service query afterwards and toasts failures. */
export function useServiceAction<V, R = unknown>(fn: (v: V) => Promise<R>, opts: { success?: string; onDone?: (r: R) => void } = {}) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: qk(getTenant(), 'service') });
      if (opts.success) notify.success(opts.success);
      opts.onDone?.(r);
    },
    onError: (e) => notify.error(e),
  });
}

export type Ticket = {
  id: string; number: number; subject: string; description: string | null; status: string; priority: string; channel: string; ticketType: string;
  contactId: string | null; accountId: string | null; assigneeId: string | null; queueId: string | null; parentTicketId: string | null; mergedIntoId: string | null;
  firstResponseDueAt: string | null; resolutionDueAt: string | null; slaBreached: boolean; csatScore: number | null; createdAt: string; updatedAt: string;
};

export const TICKET_STATUSES = ['new', 'open', 'pending', 'on_hold', 'solved', 'closed'] as const;
export const TICKET_PRIORITIES = ['low', 'normal', 'high', 'urgent'] as const;

export const statusColor = (s: string): 'blue' | 'green' | 'orange' | 'gray' | 'red' => ({ new: 'blue', open: 'blue', pending: 'orange', on_hold: 'gray', solved: 'green', closed: 'gray' } as const)[s as 'new'] ?? 'gray';
export const priorityColor = (p: string): 'gray' | 'blue' | 'orange' | 'red' => ({ low: 'gray', normal: 'blue', high: 'orange', urgent: 'red' } as const)[p as 'low'] ?? 'gray';

/** "2h 15m", "12m", "overdue 3h" for an SLA due time. Pure so it can be tested. */
export function countdown(due: string | null, now = Date.now()): { label: string; overdue: boolean } | null {
  if (!due) return null;
  const ms = new Date(due).getTime() - now;
  const abs = Math.abs(ms);
  const d = Math.floor(abs / 86_400_000), h = Math.floor((abs % 86_400_000) / 3_600_000), m = Math.floor((abs % 3_600_000) / 60_000);
  const text = d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`;
  return { label: text, overdue: ms < 0 };
}
