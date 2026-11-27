'use client';

import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { useMyTasks } from '@/features/activities/api';
import { useConversations } from '@/features/inbox/api';
import type { Snapshot } from '@/features/wallboards/use-wallboard';
import { api, getTenant } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import type { ListResponse } from '@/lib/contracts';
import { qk } from '@/lib/query-client';
import type { DealRow } from './today-model';

const rec = <T,>(object: string, body: Record<string, unknown>) =>
  api.post<ListResponse<T> & { totalCount?: number }>(`/records/${object}/query`, { limit: 100, ...body });

type PaymentRow = { id: string; status?: string; amount?: { amountMinor: string; currencyCode: string } | null; paidAt?: string | null };

/**
 * Everything Today reads, from endpoints that already exist. Each source fails alone: a missing module (no inbox,
 * no payments) leaves its list empty instead of blanking the page.
 */
export function useTodayData(tenant: string) {
  const { state } = useAuth();
  const memberId = state.me?.memberships.find((m) => m.slug === tenant)?.memberId;
  const tasks = useMyTasks(false);
  const conversations = useConversations('mine', 'OPEN', '');
  const deals = useQuery({
    queryKey: qk(getTenant(), 'today', 'deals', memberId),
    enabled: !!memberId,
    queryFn: async () => (await rec<DealRow>('opportunity', { filter: { ownerId: { eq: memberId } } })).data,
  });
  const won = useQuery({
    queryKey: qk(getTenant(), 'today', 'won', memberId),
    enabled: !!memberId,
    queryFn: async () => (await rec<DealRow>('opportunity', { filter: { ownerId: { eq: memberId }, stage: { eq: 'WON' }, closeDate: { relative: { direction: 'this', unit: 'month' } } } })).data,
  });
  const payments = useQuery({
    queryKey: qk(getTenant(), 'today', 'payments'),
    queryFn: async () => (await rec<PaymentRow>('payment', { sort: 'createdAt:desc' })).data,
  });
  const people = useQuery({
    queryKey: qk(getTenant(), 'today', 'people-count'),
    queryFn: async () => (await rec<{ id: string }>('person', { limit: 1 })).totalCount ?? 0,
  });
  const boards = useQuery({
    queryKey: qk(getTenant(), 'today', 'floor'),
    retry: false,
    queryFn: async () => {
      const list = (await api.get<{ data: { id: string }[] }>('/wallboards')).data;
      const first = list[0];
      return first ? (await api.get<{ data: Snapshot }>(`/wallboards/${first.id}/snapshot`)).data : null;
    },
  });

  const loading = [tasks, conversations, deals, payments, people].some((q) => q.isPending && q.fetchStatus !== 'idle');
  return useMemo(
    () => ({
      loading,
      tasks: tasks.data ?? [],
      conversations: conversations.data ?? [],
      deals: deals.data ?? [],
      won: won.data ?? [],
      payments: payments.data ?? [],
      peopleCount: people.data ?? 0,
      floor: boards.data ?? null,
    }),
    [loading, tasks.data, conversations.data, deals.data, won.data, payments.data, people.data, boards.data],
  );
}

export type TodayData = ReturnType<typeof useTodayData>;
