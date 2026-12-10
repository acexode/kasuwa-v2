import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';

/** GET /marketing/events/:id/stats */
export type EventAttendance = { registered: number; attended: number; noShow: number; cancelled: number; capacity: number | null; attendanceRate: number };

const key = (eventId: string) => qk(getTenant(), 'marketing', 'events', eventId, 'closeout');

/** GET /marketing/events/:id/stats (read on `marketingEvent`). */
export function useEventCloseout(eventId: string) {
  return useQuery({
    queryKey: key(eventId),
    queryFn: async (): Promise<{ stats: EventAttendance }> => ({ stats: (await api.get<{ data: EventAttendance }>(`/marketing/events/${eventId}/stats`)).data }),
  });
}

/** POST /marketing/registrations/:id/cancel (update on `eventRegistration`; only registered or confirmed, 409 otherwise). */
export function useCancelRegistration() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (registrationId: string) => { await api.post(`/marketing/registrations/${registrationId}/cancel`); return registrationId; },
    onSuccess: () => void qc.invalidateQueries({ queryKey: qk(getTenant(), 'marketing') }),
    onError: (e) => notify.error(e),
  });
}

/** POST /marketing/events/:id/close-out -> { data: { noShows } } (update on `marketingEvent`). Everyone still "registered" becomes a no-show and the event completes. */
export function useCloseOutEvent(eventId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => (await api.post<{ data: { noShows: number } }>(`/marketing/events/${eventId}/close-out`)).data,
    onSuccess: () => void qc.invalidateQueries({ queryKey: qk(getTenant(), 'marketing') }),
    onError: (e) => notify.error(e),
  });
}
