'use client';

import { useQuery } from '@tanstack/react-query';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import type { QueryShape } from '@/lib/use-can';
import { useQuietAction } from '@/lib/use-quiet-action';

/** `GET /booking-pages/:id/bookings` item (booking.service.ts `listBookings`, raw columns, newest first). */
export type Booking = { id: string; guest_name: string; guest_email: string; starts_at: string; ends_at: string; status: 'confirmed' | 'cancelled' };

export function useBookings(pageId: string | null): QueryShape<Booking[]> {
  return useQuery({
    queryKey: qk(getTenant(), 'calendar', 'bookings', pageId),
    enabled: !!pageId,
    queryFn: async () => (await api.get<{ data: Booking[] }>(`/booking-pages/${pageId}/bookings`)).data,
  });
}

export type SyncResult = { status: 'synced' | 'throttled' | 'disabled' | 'failed' | 'retry'; upserted: number; skippedPrivate: number; error?: string };

/** `POST /calendar/channels/:id/sync` (calendar.service.ts `syncChannel`). */
export function useCalendarSync(): { sync: (channelId: string) => Promise<SyncResult> } {
  const m = useQuietAction((id: string) => api.post<{ data: SyncResult }>(`/calendar/channels/${id}/sync`).then((r) => r.data), 'calendar');
  return { sync: (id) => m.mutateAsync(id) };
}

/** `POST /calendar/events/:id/cancel`. The API only lets the event's creator cancel it (404 otherwise). */
export function useCancelEvent(): { cancel: (eventId: string) => Promise<void> } {
  const m = useQuietAction((id: string) => api.post(`/calendar/events/${id}/cancel`), 'calendar');
  return { cancel: async (id) => { await m.mutateAsync(id); } };
}
