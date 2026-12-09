import { useFixtureQuery } from '../w24c/fixture-data';
import { topicUnsubscribesFixture, type TopicUnsubscribe } from './topic-unsubscribes.fixtures';

export type { TopicUnsubscribe };

/** Phase 2: GET /campaigns/topic-unsubscribes -> { data: { email, topic_id, topic_name, created_at }[] } (newest first, at most 500). */
export function useTopicUnsubscribes() {
  return useFixtureQuery(['topic-unsubscribes'], topicUnsubscribesFixture);
}
