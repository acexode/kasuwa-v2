import { describe, expect, it } from 'vitest';
import { groupByDay } from './timeline-widget';

describe('groupByDay', () => {
  it('keeps order and splits on the calendar day', () => {
    const g = groupByDay([
      { happenedAt: '2026-11-26T15:00:00', n: 1 },
      { happenedAt: '2026-11-26T09:00:00', n: 2 },
      { happenedAt: '2026-11-25T11:00:00', n: 3 },
    ]);
    expect(g.map((x) => x.entries.map((e) => e.n))).toEqual([[1, 2], [3]]);
  });
});
