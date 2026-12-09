'use client';

import { ready, type FixtureQuery } from '@/lib/fixture-hook';
import { WEEKLY_FIXTURE } from './hours-preview.fixtures';

/** `GET /business-hours/calendars/:id/preview?minutes&from` (business-hours.service.ts `preview`): what due time a policy of N business minutes gives from `from`. */
export type HoursPreview = { from: string; minutes: number; due: string; open: boolean; weekly: Record<string, [string, string][]> };

const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;
const toMin = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** Fixture stand-in for the API's business-time maths: walk forward minute-blocks through the weekly windows. */
export function previewFor(weekly: HoursPreview['weekly'], minutes: number, from: Date): HoursPreview {
  const cursor = new Date(from);
  let left = minutes;
  const windowAt = (d: Date) => (weekly[DAYS[d.getDay()]!] ?? []).find(([s, e]) => d.getHours() * 60 + d.getMinutes() >= toMin(s) && d.getHours() * 60 + d.getMinutes() < toMin(e));
  const open = !!windowAt(from);
  for (let guard = 0; guard < 60 * 24 * 60 && left > 0; guard++) {
    const w = windowAt(cursor);
    if (w) {
      const room = toMin(w[1]) - (cursor.getHours() * 60 + cursor.getMinutes());
      const used = Math.min(room, left);
      cursor.setMinutes(cursor.getMinutes() + used);
      left -= used;
    } else cursor.setMinutes(cursor.getMinutes() + 1);
  }
  return { from: from.toISOString(), minutes, due: cursor.toISOString(), open, weekly };
}

/** `weeklyHint` only keeps the fixture consistent with the calendar on screen; the API reads the saved calendar and ignores it. */
export function useHoursPreview(calendarId: string | null, minutes: number, weeklyHint?: HoursPreview['weekly']): FixtureQuery<HoursPreview> {
  if (!calendarId) return { data: undefined, isLoading: false, isError: false };
  return ready(previewFor(weeklyHint ?? WEEKLY_FIXTURE, minutes, new Date()));
}
