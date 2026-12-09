import { useMutation } from '@tanstack/react-query';
import { notify } from '@/shell/notify';
import { useFixtureQuery, useFixtureWriter } from '../w24c/fixture-data';
import { broadcastLiveFixture, type BroadcastLiveState } from './broadcast-live.fixtures';

export type { BroadcastLive } from './broadcast-live.fixtures';

const key = (id: string) => ['broadcast-live', id];

/** Phase 2: GET /marketing/broadcasts/:id/stats (MARKETING_MANAGE) -> { data: { recipients, queued, sent, failed, skipped, optedOut } }. */
export function useBroadcastLive(id: string) {
  return useFixtureQuery(key(id), broadcastLiveFixture);
}

/** Phase 2: POST /marketing/broadcasts/:id/cancel (MARKETING_SEND). Only scheduled or sending broadcasts; queued messages become skipped. */
export function useCancelBroadcast(id: string) {
  const write = useFixtureWriter<BroadcastLiveState>(key(id));
  return useMutation({
    mutationFn: async () => undefined,
    onSuccess: () => write((s) => ({ cancelled: true, stats: { ...s.stats, skipped: s.stats.skipped + s.stats.queued, queued: 0 } })),
    onError: (e) => notify.error(e),
  });
}
