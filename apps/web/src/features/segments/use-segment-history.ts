import { useQuery } from '@tanstack/react-query';
import { api, getTenant } from '@/lib/api';
import { personCards } from '@/lib/person-cards';
import { qk } from '@/lib/query-client';

/** One row of GET /segments/:id/history, plus the person's name. */
export type SegmentHistoryEvent = { recordId: string; kind: 'join' | 'leave'; reason: string | null; occurredAt: string; name: string | null };

/** GET /segments/:id/history?limit=50 (read on `segment`); names come from one /records/person/query. */
export function useSegmentHistory(segmentId: string | undefined) {
  return useQuery({
    queryKey: qk(getTenant(), 'segments', segmentId, 'history'),
    enabled: !!segmentId,
    queryFn: async (): Promise<SegmentHistoryEvent[]> => {
      const rows = (await api.get<{ data: Omit<SegmentHistoryEvent, 'name'>[] }>(`/segments/${segmentId}/history`, { query: { limit: 50 } })).data;
      const cards = await personCards(rows.map((r) => r.recordId));
      return rows.map((r) => ({ ...r, name: cards.get(r.recordId)?.name ?? null }));
    },
  });
}
