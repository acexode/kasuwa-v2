'use client';

import { useQuery } from '@tanstack/react-query';
import { useMyTasks } from '@/features/activities/api';
import { useWfMutation, useWfQuery, wfApi } from '@/features/workflows/api';
import { api, getTenant } from '@/lib/api';
import type { ItemResponse, ListResponse } from '@/lib/contracts';
import { qk } from '@/lib/query-client';
import type { DealRow } from './today-model';

/** Extra reads for the dashboard widgets. Each one fails alone and leaves its widget in an empty state. */

export type Amounts = { PIPELINE: number; BEST_CASE: number; COMMIT: number; CLOSED: number };
export type ForecastPeriod = { id: string; name: string; kind: string; startsOn: string; endsOn: string };
export type ForecastRow = { memberId: string; name: string; own: Amounts; forecast: Amounts; quota: number | null; attainmentPct: number | null };

/** Quarter forecast. `forecast` amounts are cumulative (commit includes won, best case includes commit). Money is in minor units. */
export function useQuarterForecast(enabled: boolean) {
  return useQuery({
    queryKey: qk(getTenant(), 'today', 'forecast'),
    enabled,
    retry: false,
    queryFn: async () => {
      const period = (await api.get<ItemResponse<ForecastPeriod | null>>('/fiscal/current', { query: { kind: 'QUARTER' } })).data;
      if (!period) return null;
      const res = (await api.get<ItemResponse<{ period: ForecastPeriod; rows: ForecastRow[] }>>('/forecast', { query: { periodId: period.id } })).data;
      return { period: res.period, rows: res.rows };
    },
  });
}

export function useTodayApprovals(enabled: boolean) {
  const inbox = useWfQuery(['approvals', 'inbox'], wfApi.inbox, enabled);
  const decide = useWfMutation(({ id, decision }: { id: string; decision: 'approve' | 'reject' }) => wfApi.decide(id, decision, ''), [['approvals', 'inbox']]);
  return { items: inbox.data ?? [], loading: inbox.isPending && inbox.fetchStatus !== 'idle', decide };
}

/** Every open deal in the workspace the viewer can see (a manager's pipeline), as opposed to `useTodayData().deals`, which is "mine". */
export function useTeamDeals(enabled: boolean) {
  return useQuery({
    queryKey: qk(getTenant(), 'today', 'team-deals'),
    enabled,
    queryFn: async () => (await api.post<ListResponse<DealRow>>('/records/opportunity/query', { limit: 100 })).data,
  });
}

/** Today's tasks including finished ones, so the agenda can show what is already done. */
export const useAgendaTasks = () => useMyTasks(true);

