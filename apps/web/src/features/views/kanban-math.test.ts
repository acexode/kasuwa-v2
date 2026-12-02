import { describe, expect, it } from 'vitest';
import { stageShares } from './kanban-math';

describe('stageShares', () => {
  it('shares by value when columns have totals', () => {
    const r = stageShares([{ key: 'a', label: 'A', count: 5, total: 300 }, { key: 'b', label: 'B', count: 1, total: 100 }, { key: 'c', label: 'C', count: 0, total: null }]);
    expect(r.by).toBe('value');
    expect(r.shares.map((s) => s.pct)).toEqual([75, 25, 0]);
  });
  it('falls back to counts, and to zero for an empty board', () => {
    expect(stageShares([{ key: 'a', label: 'A', count: 1, total: null }, { key: 'b', label: 'B', count: 3, total: 0 }]).shares.map((s) => s.pct)).toEqual([25, 75]);
    expect(stageShares([{ key: 'a', label: 'A', count: 0, total: null }]).shares[0]!.pct).toBe(0);
  });
});
