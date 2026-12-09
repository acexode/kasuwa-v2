// W24-C phase 1 sample data, replaced by the API in phase 2.
import type { FixtureVariant } from '../w24c/fixture-data';

/** GET /marketing/events/:id/stats */
export type EventAttendance = { registered: number; attended: number; noShow: number; cancelled: number; capacity: number | null; attendanceRate: number };
/** What this phase remembers between actions; phase 2 re-reads the page's own queries instead. */
export type EventCloseoutState = { stats: EventAttendance; cancelledIds: string[]; closedOut: boolean };

export const eventCloseoutFixture = (v: FixtureVariant): EventCloseoutState => ({
  cancelledIds: [],
  closedOut: false,
  stats: v === 'empty'
    ? { registered: 0, attended: 0, noShow: 0, cancelled: 0, capacity: null, attendanceRate: 0 }
    : { registered: 64, attended: 41, noShow: 0, cancelled: 3, capacity: 80, attendanceRate: 64 },
});
