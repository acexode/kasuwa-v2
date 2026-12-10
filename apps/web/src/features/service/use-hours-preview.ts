'use client';

import type { QueryShape } from '@/lib/use-can';
import { useServiceQuery } from './hooks';

/** `GET /business-hours/calendars/:id/preview?minutes&from` (business-hours.service.ts `preview`): what due time a policy of N business minutes gives from `from`. */
export type HoursPreview = { from: string; minutes: number; due: string; open: boolean; weekly: Record<string, [string, string][]> };

/** The API reads the saved calendar, so the card shows what is stored (save the calendar first to see an edit). */
export function useHoursPreview(calendarId: string | null, minutes: number): QueryShape<HoursPreview> {
  const q = useServiceQuery<HoursPreview>(calendarId ? `/business-hours/calendars/${calendarId}/preview?minutes=${minutes}` : null);
  return q;
}
