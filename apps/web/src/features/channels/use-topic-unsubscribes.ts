import { useQuery } from '@tanstack/react-query';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';

/** GET /campaigns/topic-unsubscribes rows, exactly as the service returns them (snake_case). */
export type TopicUnsubscribe = { email: string; topic_id: string; topic_name: string; created_at: string };

/** GET /campaigns/topic-unsubscribes (newest first, at most 500). */
export function useTopicUnsubscribes() {
  return useQuery({
    queryKey: qk(getTenant(), 'campaigns', 'topic-unsubscribes'),
    queryFn: async () => (await api.get<{ data: TopicUnsubscribe[] }>('/campaigns/topic-unsubscribes')).data,
  });
}
