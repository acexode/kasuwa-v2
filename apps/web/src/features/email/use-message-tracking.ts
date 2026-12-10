'use client';

import { useQuery } from '@tanstack/react-query';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import type { QueryShape } from '@/lib/use-can';

/** `GET /messages/:id/tracking` (tracking.service.ts `stats`). Bot events (mail scanners, link checkers) are counted apart from real opens and clicks. */
export type MessageTracking = { opens: number; clicks: number; botEvents: number };

export function useMessageTracking(messageId: string): QueryShape<MessageTracking> {
  return useQuery({ queryKey: qk(getTenant(), 'mail', 'tracking', messageId), queryFn: async () => (await api.get<{ data: MessageTracking }>(`/messages/${messageId}/tracking`)).data });
}
