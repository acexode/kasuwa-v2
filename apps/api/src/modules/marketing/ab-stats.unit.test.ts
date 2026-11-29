import { describe, expect, it } from 'vitest';
import { normCdf, probabilityToBeat, verdict, wilson } from './ab-stats';

describe('ab-stats', () => {
  it('normal CDF matches known values', () => {
    expect(normCdf(0)).toBeCloseTo(0.5, 6);
    expect(normCdf(1.6449)).toBeCloseTo(0.95, 3);
    expect(normCdf(-1.96)).toBeCloseTo(0.025, 3);
  });

  it('wilson stays inside 0..1 and brackets the rate', () => {
    const [p, lo, hi] = wilson(0, 10);
    expect(p).toBe(0);
    expect(lo).toBe(0);
    expect(hi).toBeGreaterThan(0.2);
    const [q, l2, h2] = wilson(35, 1000);
    expect(l2).toBeLessThan(q);
    expect(h2).toBeGreaterThan(q);
    expect(wilson(0, 0)).toEqual([0, 0, 0]);
  });

  it('two-proportion test: a big gap on big samples is near certain, a small one is not', () => {
    expect(probabilityToBeat(118, 1000, 61, 1000)).toBeGreaterThan(0.999);
    expect(probabilityToBeat(52, 600, 48, 600)).toBeLessThan(0.7);
    expect(probabilityToBeat(5, 0, 1, 10)).toBe(0.5);
  });

  it('never calls a winner below the threshold', () => {
    // 6.1% vs 8.9% on 296 each: not clear at 95%.
    const v = verdict([{ id: 'a', label: 'A', n: 296, x: 18 }, { id: 'b', label: 'B', n: 296, x: 24 }], 95);
    expect(v.leaderId).toBe('b');
    expect(v.significant).toBe(false);
    const clear = verdict([{ id: 'a', label: 'A', n: 296, x: 18 }, { id: 'b', label: 'B', n: 296, x: 30 }], 95);
    expect(clear.confidence).toBeGreaterThan(0.95);
    expect(clear.significant).toBe(true);
    expect(verdict([{ id: 'a', label: 'A', n: 296, x: 18 }, { id: 'b', label: 'B', n: 296, x: 30 }], 99).significant).toBe(false);
  });

  it('is not significant with an empty arm or a tie', () => {
    expect(verdict([{ id: 'a', label: 'A', n: 0, x: 0 }, { id: 'b', label: 'B', n: 10, x: 5 }], 90).significant).toBe(false);
    expect(verdict([{ id: 'a', label: 'A', n: 100, x: 10 }, { id: 'b', label: 'B', n: 100, x: 10 }], 90).significant).toBe(false);
  });
});
