import { useQuery } from '@tanstack/react-query';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';

/** GET /timeline/types -> { data: { name, label, icon }[] } (every event name the timeline can hold, custom ones included). */
export type TimelineType = { name: string; label: string; icon: string | null };

export const useTimelineTypes = () =>
  useQuery({ queryKey: qk(getTenant(), 'timeline', 'types'), staleTime: 5 * 60_000, queryFn: async () => (await api.get<{ data: TimelineType[] }>('/timeline/types')).data });
