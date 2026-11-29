import { zonedToUtc } from '../calendar/availability';

export type PayoutSchedule = { time: string; days: 'DAILY' | 'WEEKDAYS'; timeZone: string };

const ymd = (d: Date, tz: string): string => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
const addDays = (date: string, n: number): string => new Date(new Date(`${date}T12:00:00Z`).getTime() + n * 86_400_000).toISOString().slice(0, 10);
const weekdayOf = (date: string): number => new Date(`${date}T12:00:00Z`).getUTCDay();

/** The next moment money lands: the schedule's time of day in its time zone, skipping weekends for WEEKDAYS. Always after `now`. */
export function nextPayoutAt(now: Date, s: PayoutSchedule): Date {
  const today = ymd(now, s.timeZone);
  for (let n = 0; n <= 9; n++) {
    const date = addDays(today, n);
    if (s.days === 'WEEKDAYS' && [0, 6].includes(weekdayOf(date))) continue;
    const at = zonedToUtc(date, s.time, s.timeZone);
    if (at.getTime() > now.getTime()) return at;
  }
  return zonedToUtc(addDays(today, 1), s.time, s.timeZone);
}

export type PayoutFigures = { grossMinor: bigint; refundsMinor: bigint; feesMinor: bigint };

/** What reaches the bank: money received, less refunds paid out, less every fee the provider took (refund fees included). */
export const netPayout = (f: PayoutFigures): bigint => f.grossMinor - f.refundsMinor - f.feesMinor;
