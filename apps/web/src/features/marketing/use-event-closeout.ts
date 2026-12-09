import { useMutation } from '@tanstack/react-query';
import { notify } from '@/shell/notify';
import { useFixtureQuery, useFixtureWriter } from '../w24c/fixture-data';
import { eventCloseoutFixture, type EventCloseoutState } from './event-closeout.fixtures';

export type { EventAttendance } from './event-closeout.fixtures';

const key = (eventId: string) => ['event-closeout', eventId];

/** Phase 2: GET /marketing/events/:id/stats -> { data: { registered, attended, noShow, cancelled, capacity, attendanceRate } }. */
export function useEventCloseout(eventId: string) {
  return useFixtureQuery(key(eventId), eventCloseoutFixture);
}

/** Phase 2: POST /marketing/registrations/:id/cancel (only registered or confirmed; 409 otherwise). */
export function useCancelRegistration(eventId: string) {
  const write = useFixtureWriter<EventCloseoutState>(key(eventId));
  return useMutation({
    mutationFn: async (registrationId: string) => registrationId,
    onSuccess: (id) => write((s) => ({ ...s, cancelledIds: [...s.cancelledIds, id], stats: { ...s.stats, cancelled: s.stats.cancelled + 1, registered: Math.max(0, s.stats.registered - 1) } })),
    onError: (e) => notify.error(e),
  });
}

/** Phase 2: POST /marketing/events/:id/close-out -> { data: { noShows } }. Everyone still "registered" becomes a no-show and the event completes. */
export function useCloseOutEvent(eventId: string, stillRegistered: number) {
  const write = useFixtureWriter<EventCloseoutState>(key(eventId));
  return useMutation({
    mutationFn: async () => ({ noShows: stillRegistered }),
    onSuccess: (r) => write((s) => ({ ...s, closedOut: true, stats: { ...s.stats, noShow: s.stats.noShow + r.noShows } })),
    onError: (e) => notify.error(e),
  });
}
