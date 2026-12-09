// W24-C phase 1 sample data, replaced by the API in phase 2.
import type { FixtureVariant } from '../w24c/fixture-data';

/** GET /campaigns/topic-unsubscribes rows, exactly as the service returns them (snake_case). */
export type TopicUnsubscribe = { email: string; topic_id: string; topic_name: string; created_at: string };

const at = (d: number, h: number) => new Date(Date.UTC(2026, 11, 9 - d, h, 12)).toISOString();

export const topicUnsubscribesFixture = (v: FixtureVariant): TopicUnsubscribe[] => v === 'empty' ? [] : [
  { email: 'adaeze.nwosu@nwosuprovisions.ng', topic_id: 't-1', topic_name: 'Weekly price list', created_at: at(0, 8) },
  { email: 'bola.ogunleye@ogunleyefoods.com', topic_id: 't-1', topic_name: 'Weekly price list', created_at: at(1, 17) },
  { email: 'yusuf.garba@gargabrothers.ng', topic_id: 't-2', topic_name: 'New product announcements', created_at: at(3, 10) },
  { email: 'ngozi.okeke@okekepharma.ng', topic_id: 't-3', topic_name: 'Event invitations', created_at: at(6, 13) },
  { email: 'sade.balogun@balogunretail.com', topic_id: 't-2', topic_name: 'New product announcements', created_at: at(9, 9) },
];
