import { describe, expect, it } from 'vitest';
import { verdict } from './ab-stats';
import { AbTestService } from './ab-tests.service';
import { bestHour, budgetLine, capRetryAt, monthStart, nextAtHour } from './send-gate';

const DAY = 86_400_000;
const at = (iso: string) => new Date(iso);

describe('frequency cap window', () => {
  const now = at('2026-12-10T12:00:00Z');
  it('lets a person under the cap through', () => {
    expect(capRetryAt([at('2026-12-09T10:00:00Z'), at('2026-12-08T10:00:00Z')], 3, now)).toBeNull();
  });
  it('holds a person at the cap until the oldest send leaves the 7-day window', () => {
    const sends = [at('2026-12-04T13:00:00Z'), at('2026-12-08T10:00:00Z'), at('2026-12-09T10:00:00Z')];
    const retry = capRetryAt(sends, 3, now)!;
    expect(retry.getTime()).toBe(at('2026-12-04T13:00:00Z').getTime() + 7 * DAY + 1000);
    expect(retry.getTime()).toBeGreaterThan(now.getTime());
  });
  it('ignores sends that already left the window', () => {
    const sends = [at('2026-12-01T10:00:00Z'), at('2026-12-02T10:00:00Z'), at('2026-12-09T10:00:00Z')];
    expect(capRetryAt(sends, 3, now)).toBeNull();
  });
  it('over the cap waits for enough old sends to leave, not just the oldest', () => {
    // 4 sends in the window with a cap of 3: one must leave, so the second-oldest decides.
    const sends = [at('2026-12-05T10:00:00Z'), at('2026-12-06T10:00:00Z'), at('2026-12-08T10:00:00Z'), at('2026-12-09T10:00:00Z')];
    expect(capRetryAt(sends, 3, now)!.getTime()).toBe(at('2026-12-06T10:00:00Z').getTime() + 7 * DAY + 1000);
  });
});

describe('budget arithmetic', () => {
  it('shows what is left after this send', () => {
    const l = budgetLine(120_000_000, 40_000_000, 1_000_000);
    expect(l).toMatchObject({ leftMinor: 79_000_000, usedPercent: 34, over: false });
  });
  it('flags going over but never reports a negative balance', () => {
    const l = budgetLine(1_000_000, 900_000, 300_000);
    expect(l).toMatchObject({ leftMinor: 0, over: true, usedPercent: 120 });
  });
  it('exactly using the budget is not over', () => {
    expect(budgetLine(1_000_000, 700_000, 300_000).over).toBe(false);
  });
  it('starts the month in UTC', () => {
    expect(monthStart(at('2026-12-17T10:00:00Z')).toISOString()).toBe('2026-12-01T00:00:00.000Z');
  });
});

describe('best time per person', () => {
  it('uses the person own most-read hour once they have 3 reads', () => {
    expect(bestHour([9, 9, 20], 3, 14)).toBe(9);
  });
  it('falls back to the segment best hour with fewer than 3 reads', () => {
    expect(bestHour([9, 9], 3, 14)).toBe(14);
    expect(bestHour([], 3, 14)).toBe(14);
  });
  it('returns null when there is no history anywhere', () => {
    expect(bestHour([], 3, null)).toBeNull();
  });
  it('breaks ties toward the earlier hour', () => {
    expect(bestHour([8, 8, 17, 17, 12], 3, null)).toBe(8);
  });
  it('finds the next occurrence of the hour within 24 hours in the workspace time zone', () => {
    const from = at('2026-12-10T08:30:00Z'); // 09:30 in Lagos
    const next = nextAtHour(18, from, 'Africa/Lagos');
    expect(next.toISOString()).toBe('2026-12-10T17:00:00.000Z');
    expect(next.getTime() - from.getTime()).toBeLessThan(DAY);
    // Already inside that hour: go now.
    expect(nextAtHour(9, from, 'Africa/Lagos').getTime()).toBe(from.getTime());
    // The hour has passed today: tomorrow, still under 24 h.
    const tomorrow = nextAtHour(7, from, 'Africa/Lagos');
    expect(tomorrow.toISOString()).toBe('2026-12-11T06:00:00.000Z');
    expect(tomorrow.getTime() - from.getTime()).toBeLessThan(DAY);
  });
});

describe('email A/B significance gating', () => {
  const v = (label: string, sent: number, opened: number) => ({ id: label, label, sent, opened, clicked: 0 });
  it('does not call a winner on a gap that could be luck', () => {
    const r = AbTestService.verdictOf([v('A', 20, 6), v('B', 20, 8)], 'open', 95);
    expect(r.significant).toBe(false);
    expect(r.leaderId).toBe('B');
  });
  it('calls a clear winner', () => {
    expect(AbTestService.verdictOf([v('A', 400, 80), v('B', 400, 130)], 'open', 95)).toMatchObject({ significant: true, leaderId: 'B' });
  });
  it('the same gap can pass 90% and fail 99%', () => {
    const vs = [v('A', 100, 20), v('B', 100, 30)];
    const conf = verdict(vs.map((x) => ({ id: x.id, label: x.label, n: x.sent, x: x.opened })), 90).confidence * 100;
    expect(conf).toBeGreaterThan(90);
    expect(conf).toBeLessThan(99);
    expect(AbTestService.verdictOf(vs, 'open', 90).significant).toBe(true);
    expect(AbTestService.verdictOf(vs, 'open', 99).significant).toBe(false);
  });
  it('a tie is never significant', () => {
    expect(AbTestService.verdictOf([v('A', 100, 20), v('B', 100, 20)], 'open', 90).significant).toBe(false);
  });
});
