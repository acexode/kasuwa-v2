// W24-C phase 1 sample data, replaced by the API in phase 2.
import type { FixtureVariant } from '../w24c/fixture-data';

/** GET /marketing/broadcasts/:id/stats */
export type BroadcastLive = { recipients: number; queued: number; sent: number; failed: number; skipped: number; optedOut: number };
export type BroadcastLiveState = { stats: BroadcastLive; cancelled: boolean };

export const broadcastLiveFixture = (v: FixtureVariant): BroadcastLiveState => ({
  cancelled: false,
  stats: v === 'empty'
    ? { recipients: 0, queued: 0, sent: 0, failed: 0, skipped: 0, optedOut: 0 }
    : { recipients: 1840, queued: 1126, sent: 702, failed: 4, skipped: 8, optedOut: 3 },
});
