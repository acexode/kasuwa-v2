export const LOCK_THRESHOLD = 10;
export const LOCK_MINUTES = 15;

export type LockoutState = { failures: number; lastFailedAt: Date | null; lockedUntil: Date | null };

/** Progressive delay in ms before the next attempt is processed: 0,0,0,1s,2s,4s... capped at 30s. */
export function progressiveDelayMs(failures: number): number {
  if (failures < 3) return 0;
  return Math.min(30_000, 1000 * 2 ** (failures - 3));
}

export function isLocked(state: LockoutState, now: Date = new Date()): boolean {
  return !!state.lockedUntil && state.lockedUntil.getTime() > now.getTime();
}

/** Applies a failed attempt. The 10th failure locks the account for 15 minutes; the counter restarts after the lock expires. */
export function recordFailure(state: LockoutState, now: Date = new Date()): LockoutState {
  const expired = state.lockedUntil !== null && state.lockedUntil.getTime() <= now.getTime();
  const failures = (expired ? 0 : state.failures) + 1;
  const lockedUntil = failures >= LOCK_THRESHOLD ? new Date(now.getTime() + LOCK_MINUTES * 60_000) : null;
  return { failures, lastFailedAt: now, lockedUntil };
}
