import { userDateTimeFormat } from '@/lib/locale-defaults';
/** "Fri 4 Dec, 17:00": a moment in the viewer's time zone, the way the Forecast subtitle and reminder lines name it. */
export function whenText(iso: string, timeZone: string, locale: string): string {
  const parts = (o: Intl.DateTimeFormatOptions) => userDateTimeFormat(locale, { timeZone, ...o }).formatToParts(new Date(iso));
  const pick = (ps: Intl.DateTimeFormatPart[], type: string) => ps.find((p) => p.type === type)?.value ?? '';
  const day = parts({ weekday: 'short', day: 'numeric', month: 'short' });
  const time = parts({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  return `${pick(day, 'weekday')} ${pick(day, 'day')} ${pick(day, 'month')}, ${pick(time, 'hour')}:${pick(time, 'minute')}`;
}

/** The calendar day of a moment in a time zone, for "same day" checks. */
export const dayKey = (iso: string, timeZone: string): string => userDateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
