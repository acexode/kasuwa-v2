// W24-C phase 1 sample data, replaced by the API in phase 2.

/** POST /forecast/periods/:periodId/remind -> { data: { reminded } }: how many reps who had not submitted were nudged (nobody twice in a day). */
export type RemindResult = { reminded: number };
/** PUT /forecast/periods/:periodId/lock { lockAt } -> the period's lock, in the shape GET .../lock returns. */
export type PeriodLock = { lockAt: string; custom: boolean; locked: boolean; reopenedUntil: string | null; reopenedBy: string | null; reopenReason: string | null };

/** Phase 1 has no server to count reps, so the nudge reports every rep the page says has not submitted. */
export const sampleRemind = (notSubmitted: number): RemindResult => ({ reminded: notSubmitted });
export const sampleLock = (lockAt: string | null, fallback: string): PeriodLock => ({ lockAt: lockAt ?? fallback, custom: lockAt !== null, locked: false, reopenedUntil: null, reopenedBy: null, reopenReason: null });
