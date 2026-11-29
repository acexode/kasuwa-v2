'use client';

import { useQuery } from '@tanstack/react-query';
import { useMyTasks } from '@/features/activities/api';
import { useWfMutation, useWfQuery, wfApi } from '@/features/workflows/api';
import { api, getTenant } from '@/lib/api';
import type { ItemResponse, Money } from '@/lib/contracts';
import { qk } from '@/lib/query-client';
import type { HomeRange } from './home-prefs';

/** Extra reads for the dashboard widgets. Each one fails alone and leaves its widget in an empty state. */

export type Amounts = { PIPELINE: number; BEST_CASE: number; COMMIT: number; CLOSED: number };

export type AttentionItem = { id: string; name: string; stage: string; closeDate: string | null; amount: Money | null; isRotting: boolean; rottingSince: string | null; noRateCurrency?: string };
/** What the rep and manager Homes show for one period in one currency (minor units, already converted by the API). */
export type HomeFigures = {
  range: HomeRange;
  currency: string;
  periodName: string | null;
  windows: { closed: { from: string; to: string }; open: { from: string; to: string } };
  /** Currencies with no stored rate to `currency`: the figures are incomplete, so the widgets show the no-rate state. */
  noRate: string[];
  /** Multiplier to `currency` for each source currency. */
  rates: Record<string, number>;
  me?: { memberId: string; amounts: Amounts; quota: number | null; attention: { count: number; items: AttentionItem[] } };
  team?: {
    amounts: Amounts; quota: number | null;
    leaderboard: { memberId: string; name: string; closed: number; quota: number | null }[];
    pipeline: { openCount: number; openTotal: number; stages: { stage: string; name: string; count: number; total: number }[] };
  };
};

/** Home figures for the chosen period and currency. `me` is the signed-in person; `team` is what they may see across the workspace. */
export function useHomeFigures(scope: 'me' | 'team', range: HomeRange, currency: string, enabled = true) {
  return useQuery({
    queryKey: qk(getTenant(), 'today', 'home', scope, range, currency),
    enabled,
    retry: false,
    queryFn: async () => (await api.get<ItemResponse<HomeFigures>>('/forecast/home', { query: { range, currency, scope } })).data,
  });
}

export function useTodayApprovals(enabled: boolean) {
  const inbox = useWfQuery(['approvals', 'inbox'], wfApi.inbox, enabled);
  const decide = useWfMutation(({ id, decision }: { id: string; decision: 'approve' | 'reject' }) => wfApi.decide(id, decision, ''), [['approvals', 'inbox']]);
  return { items: inbox.data ?? [], loading: inbox.isPending && inbox.fetchStatus !== 'idle', decide };
}

/** Today's tasks including finished ones, so the agenda can show what is already done. */
export const useAgendaTasks = () => useMyTasks(true);

