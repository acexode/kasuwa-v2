'use client';

import { ready, type FixtureQuery } from '@/lib/fixture-hook';
import { BOOKINGS_FIXTURE } from './calendar-tools.fixtures';

/** `GET /booking-pages/:id/bookings` item (booking.service.ts `listBookings`, raw columns, newest first). */
export type Booking = { id: string; guest_name: string; guest_email: string; starts_at: string; ends_at: string; status: 'confirmed' | 'cancelled' };

export function useBookings(pageId: string | null): FixtureQuery<Booking[]> {
  return pageId ? ready(BOOKINGS_FIXTURE) : { data: undefined, isLoading: false, isError: false };
}

export type SyncResult = { status: 'synced' | 'throttled' | 'disabled' | 'failed' | 'retry'; upserted: number; skippedPrivate: number; error?: string };

/** `POST /calendar/channels/:id/sync` (calendar.service.ts `syncChannel`). */
export function useCalendarSync(): { sync: (channelId: string) => Promise<SyncResult> } {
  return { sync: async () => ({ status: 'synced', upserted: 6, skippedPrivate: 2 }) };
}

/** `POST /calendar/events/:id/cancel`. The API only lets the event's creator cancel it (404 otherwise). */
export function useCancelEvent(): { cancel: (eventId: string) => Promise<void> } {
  return { cancel: async () => undefined };
}
