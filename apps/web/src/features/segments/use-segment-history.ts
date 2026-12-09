import { useFixtureQuery } from '../w24c/fixture-data';
import { segmentHistoryFixture, type SegmentHistoryEvent } from './segment-history.fixtures';

export type { SegmentHistoryEvent };

/** Phase 2: GET /segments/:id/history?limit=50 -> { data: { recordId, kind, reason, occurredAt }[] }; names from POST /records/person/query. */
export function useSegmentHistory(segmentId: string | undefined) {
  return useFixtureQuery(['segment-history', segmentId ?? ''], segmentHistoryFixture, !!segmentId);
}
