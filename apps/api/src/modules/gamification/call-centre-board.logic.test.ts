import { describe, expect, it } from 'vitest';
import { DEFAULT_WEIGHTS, biggestMove, callsPart, csatPart, overallScore, rankAgents, validWeights, weekdaysBetween } from './call-centre-board.logic';

describe('overallScore', () => {
  it('weights the four parts', () => {
    expect(overallScore({ qa: 90, csat: 80, calls: 100, adherence: 50 }, DEFAULT_WEIGHTS)).toBe(85);
  });
  it('drops a part with no data and scales the rest', () => {
    expect(overallScore({ qa: 80, csat: 80, calls: 80, adherence: null }, DEFAULT_WEIGHTS)).toBe(80);
  });
  it('is null when nothing is measured', () => {
    expect(overallScore({ qa: null, csat: null, calls: null, adherence: null }, DEFAULT_WEIGHTS)).toBeNull();
  });
  it('ignores a part weighted zero', () => {
    expect(overallScore({ qa: 100, csat: 0, calls: 0, adherence: null }, { qa: 100, csat: 0, calls: 0, adherence: 0 })).toBe(100);
  });
});

describe('parts', () => {
  it('turns CSAT into a percentage', () => {
    expect(csatPart(4.6)).toBe(92);
    expect(csatPart(null)).toBeNull();
  });
  it('caps calls against target at 100', () => {
    expect(callsPart(10, 20, 1)).toBe(50);
    expect(callsPart(500, 20, 5)).toBe(100);
  });
  it('counts weekdays', () => {
    expect(weekdaysBetween(new Date('2026-11-23T00:00:00Z'), new Date('2026-11-30T00:00:00Z'))).toBe(5);
    expect(weekdaysBetween(new Date('2026-11-28T00:00:00Z'), new Date('2026-11-30T00:00:00Z'))).toBe(0);
  });
});

describe('rankAgents', () => {
  it('orders by score, then calls, and puts unscored agents last', () => {
    const r = rankAgents([{ name: 'B', overall: 80, calls: 10 }, { name: 'A', overall: 80, calls: 20 }, { name: 'C', overall: null, calls: 99 }, { name: 'D', overall: 90, calls: 1 }]);
    expect(r.map((x) => `${x.rank}${x.name}`)).toEqual(['1D', '2A', '3B', '4C']);
  });
});

describe('biggestMove', () => {
  it('finds the biggest rise in comparable points', () => {
    expect(biggestMove({ qa: 68, csat: 4.2, adherence: null }, { qa: 81, csat: 4.7, adherence: null }, 'up')).toEqual({ metric: 'qa', from: 68, to: 81, change: 13 });
  });
  it('finds a fall, and nothing when nothing fell', () => {
    expect(biggestMove({ qa: 80, csat: 4, adherence: null }, { qa: 71, csat: 4, adherence: null }, 'down')?.metric).toBe('qa');
    expect(biggestMove({ qa: 80, csat: 4, adherence: null }, { qa: 85, csat: 4.5, adherence: null }, 'down')).toBeNull();
  });
});

describe('validWeights', () => {
  it('needs whole percentages summing to 100', () => {
    expect(validWeights(DEFAULT_WEIGHTS)).toBe(true);
    expect(validWeights({ qa: 50, csat: 30, calls: 20, adherence: 10 })).toBe(false);
    expect(validWeights({ qa: 40.5, csat: 29.5, calls: 20, adherence: 10 })).toBe(false);
  });
});

import { periodBounds } from './call-centre-board.logic';

describe('periodBounds', () => {
  const now = new Date('2026-11-28T10:00:00Z'); // a Saturday
  it('starts the week on Monday, local time', () => {
    const p = periodBounds('week', now);
    expect(p.from.toISOString()).toBe('2026-11-22T23:00:00.000Z');
    expect(p.prevFrom.toISOString()).toBe('2026-11-15T23:00:00.000Z');
    expect(p.prevTo).toEqual(p.from);
  });
  it('starts the month and quarter on the first', () => {
    expect(periodBounds('month', now).from.toISOString()).toBe('2026-10-31T23:00:00.000Z');
    expect(periodBounds('month', now).prevFrom.toISOString()).toBe('2026-09-30T23:00:00.000Z');
    expect(periodBounds('quarter', now).from.toISOString()).toBe('2026-09-30T23:00:00.000Z');
    expect(periodBounds('quarter', now).prevFrom.toISOString()).toBe('2026-06-30T23:00:00.000Z');
  });
});
