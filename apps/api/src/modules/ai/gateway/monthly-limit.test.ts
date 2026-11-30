import { describe, expect, it } from 'vitest';
import { AiMonthlyLimitError, limitStatus, MonthlyUsageCache } from './monthly-limit';

describe('limitStatus', () => {
  it('has no state without a limit', () => {
    expect(limitStatus(500, null)).toEqual({ limit: null, percentUsed: null, state: 'none' });
  });
  it('is ok below 80%, warns from 80%, and is reached at 100%', () => {
    expect(limitStatus(74_000, 100_000)).toMatchObject({ percentUsed: 74, state: 'ok' });
    expect(limitStatus(79_999, 100_000).state).toBe('ok');
    expect(limitStatus(80_000, 100_000).state).toBe('warning');
    expect(limitStatus(100_000, 100_000).state).toBe('reached');
    expect(limitStatus(130_000, 100_000)).toMatchObject({ percentUsed: 130, state: 'reached' });
  });
});

describe('MonthlyUsageCache', () => {
  it('expires, adds spend and clears', () => {
    let t = 0;
    const c = new MonthlyUsageCache(1000, () => t);
    c.set('a', 10, 1);
    c.add('a', 2.5);
    expect(c.get('a')?.used).toBe(3.5);
    t = 1001;
    expect(c.get('a')).toBeUndefined();
    c.set('a', null, 0);
    c.clear('a');
    expect(c.get('a')).toBeUndefined();
  });
});

describe('AiMonthlyLimitError', () => {
  it('is a 429 problem with the ai_monthly_limit code', () => {
    const e = new AiMonthlyLimitError(120, 100);
    expect(e.getStatus()).toBe(429);
    expect(e.slug).toBe('ai_limit_reached');
    expect(e.code).toBe('ai_monthly_limit');
    expect(e.detail).toContain('Settings');
  });
});
