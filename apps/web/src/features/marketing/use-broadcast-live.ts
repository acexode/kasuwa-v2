import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';

/** GET /marketing/broadcasts/:id/stats */
export type BroadcastLive = { recipients: number; queued: number; sent: number; failed: number; skipped: number; optedOut: number };
export type BroadcastLiveState = { stats: BroadcastLive; cancelled: boolean };

const key = (id: string) => qk(getTenant(), 'marketing', 'broadcasts', id, 'live');
const fetchStats = async (id: string) => (await api.get<{ data: BroadcastLive }>(`/marketing/broadcasts/${id}/stats`)).data;

/** GET /marketing/broadcasts/:id/stats (MARKETING_MANAGE). Counts refresh every 15 seconds while the card is open. */
export function useBroadcastLive(id: string) {
  return useQuery({ queryKey: key(id), refetchInterval: 15_000, queryFn: async (): Promise<BroadcastLiveState> => ({ stats: await fetchStats(id), cancelled: false }) });
}

/** POST /marketing/broadcasts/:id/cancel (MARKETING_SEND). Only scheduled or sending broadcasts; queued messages become skipped. */
export function useCancelBroadcast(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (): Promise<BroadcastLiveState> => { await api.post(`/marketing/broadcasts/${id}/cancel`); return { stats: await fetchStats(id), cancelled: true }; },
    onSuccess: (s) => { qc.setQueryData(key(id), s); void qc.invalidateQueries({ queryKey: qk(getTenant(), 'marketing') }); },
    onError: (e) => notify.error(e),
  });
}
