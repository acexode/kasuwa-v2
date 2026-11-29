import { describe, expect, it } from 'vitest';
import { defaultLockAt, isLocked, reminderDue } from './lock.logic';

const rule = { weekday: 5, time: '17:00', weeksBeforeEnd: 4, timeZone: 'Africa/Lagos' };

describe('defaultLockAt', () => {
  it('is the first Friday on or after four weeks before the quarter ends (Fri 4 Dec, 17:00)', () => {
    expect(defaultLockAt('2026-12-31', rule).toISOString()).toBe('2026-12-04T16:00:00.000Z');
  });
  it('keeps the same day when the target is already the chosen weekday', () => {
    expect(defaultLockAt('2026-12-25', rule).toISOString()).toBe('2026-11-27T16:00:00.000Z');
  });
  it('never falls after the period ends', () => {
    expect(defaultLockAt('2026-12-31', { ...rule, weeksBeforeEnd: 0, weekday: 6 }).toISOString()).toBe('2026-12-26T16:00:00.000Z');
  });
});

describe('isLocked', () => {
  const lockAt = new Date('2026-12-04T16:00:00Z');
  it('is open before the lock and locked after', () => {
    expect(isLocked(new Date('2026-12-04T15:59:00Z'), lockAt, null)).toBe(false);
    expect(isLocked(new Date('2026-12-04T16:00:00Z'), lockAt, null)).toBe(true);
  });
  it('is open while a reopen window runs and locked again after it', () => {
    const until = new Date('2026-12-06T16:00:00Z');
    expect(isLocked(new Date('2026-12-05T10:00:00Z'), lockAt, until)).toBe(false);
    expect(isLocked(new Date('2026-12-06T16:00:01Z'), lockAt, until)).toBe(true);
  });
});

describe('reminderDue', () => {
  const lockAt = new Date('2026-12-04T16:00:00Z');
  it('is due only inside the window before the lock', () => {
    expect(reminderDue(new Date('2026-12-02T15:00:00Z'), lockAt, 48)).toBe(false);
    expect(reminderDue(new Date('2026-12-02T16:00:00Z'), lockAt, 48)).toBe(true);
    expect(reminderDue(new Date('2026-12-04T16:00:00Z'), lockAt, 48)).toBe(false);
  });
});
