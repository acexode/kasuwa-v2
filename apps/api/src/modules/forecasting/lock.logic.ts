import { zonedToUtc } from '../calendar/availability';

export type LockRule = { weekday: number; time: string; weeksBeforeEnd: number; timeZone: string };

const addDays = (date: string, n: number): string => new Date(new Date(`${date}T12:00:00Z`).getTime() + n * 86_400_000).toISOString().slice(0, 10);
const weekdayOf = (date: string): number => new Date(`${date}T12:00:00Z`).getUTCDay();

/**
 * Default submission lock for a period: the first `weekday` on or after "N weeks before the period ends", at `time` in the
 * rule's time zone. It never falls after the period's last day (it then steps back a week).
 */
export function defaultLockAt(periodEndsOn: string, rule: LockRule): Date {
  let date = addDays(periodEndsOn, -7 * rule.weeksBeforeEnd);
  date = addDays(date, (rule.weekday - weekdayOf(date) + 7) % 7);
  if (date > periodEndsOn) date = addDays(date, -7);
  return zonedToUtc(date, rule.time, rule.timeZone);
}

export type LockInfo = {
  lockAt: string;
  /** True when an admin fixed the date for this period instead of using the default rule. */
  custom: boolean;
  locked: boolean;
  reopenedUntil: string | null;
  reopenedBy: string | null;
  reopenReason: string | null;
};

/** Locked from `lockAt` on, unless a manager reopened the period and that window has not passed. */
export function isLocked(now: Date, lockAt: Date, reopenedUntil: Date | null): boolean {
  if (now.getTime() < lockAt.getTime()) return false;
  return !(reopenedUntil && now.getTime() < reopenedUntil.getTime());
}

/** Whether the lock is still ahead but within `hours`: the window in which reps are reminded. */
export function reminderDue(now: Date, lockAt: Date, hours: number): boolean {
  const ms = lockAt.getTime() - now.getTime();
  return ms > 0 && ms <= hours * 3_600_000;
}
