import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';

/** `valid` is true when there are no splits or they total exactly 100. */
export type SplitType = 'REVENUE' | 'OVERLAY';
export type DealSplit = { id: string; memberId: string; percent: number; splitType: SplitType };
export type DealSplits = { splits: DealSplit[]; total: number; valid: boolean };
/** PUT body: the whole replacement set (the server rejects a set that does not total 100). */
export type SplitInput = { memberId: string; percent: number; splitType: SplitType };

export const totalOf = (s: { percent: number }[]) => Math.round(s.reduce((a, x) => a + x.percent * 100, 0)) / 100;

const key = (opportunityId: string) => qk(getTenant(), 'sales', 'opportunities', opportunityId, 'splits');

/** GET /sales/opportunities/:id/splits. */
export function useDealSplits(opportunityId: string) {
  return useQuery({ queryKey: key(opportunityId), queryFn: async () => (await api.get<{ data: DealSplits }>(`/sales/opportunities/${opportunityId}/splits`)).data });
}

/** PUT /sales/opportunities/:id/splits { splits } (update on `opportunity`; 422 unless the percents total 100) -> the saved DealSplits. */
export function useSaveSplits(opportunityId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (splits: SplitInput[]) => (await api.put<{ data: DealSplits }>(`/sales/opportunities/${opportunityId}/splits`, { splits })).data,
    onSuccess: (r) => qc.setQueryData(key(opportunityId), r),
    onError: (e) => notify.error(e),
  });
}
