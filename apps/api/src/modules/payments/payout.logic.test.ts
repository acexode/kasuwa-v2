import { describe, expect, it } from 'vitest';
import { netPayout, nextPayoutAt } from './payout.logic';

const lagos = { time: '06:00', days: 'DAILY' as const, timeZone: 'Africa/Lagos' };

describe('nextPayoutAt', () => {
  it('is 06:00 the next morning when today has passed (Lagos is UTC+1)', () => {
    expect(nextPayoutAt(new Date('2026-11-27T13:00:00Z'), lagos).toISOString()).toBe('2026-11-28T05:00:00.000Z');
  });
  it('is today when the time has not come yet', () => {
    expect(nextPayoutAt(new Date('2026-11-27T03:00:00Z'), lagos).toISOString()).toBe('2026-11-27T05:00:00.000Z');
  });
  it('skips the weekend for weekday payouts', () => {
    // Friday evening, so the next one is Monday 06:00 local.
    expect(nextPayoutAt(new Date('2026-11-27T13:00:00Z'), { ...lagos, days: 'WEEKDAYS' }).toISOString()).toBe('2026-11-30T05:00:00.000Z');
  });
});

describe('netPayout', () => {
  it('subtracts refunds and fees from the gross', () => {
    expect(netPayout({ grossMinor: 128_450_000n, refundsMinor: 0n, feesMinor: 1_926_750n })).toBe(126_523_250n);
    expect(netPayout({ grossMinor: 10_000n, refundsMinor: 2_000n, feesMinor: 300n })).toBe(7_700n);
  });
});
