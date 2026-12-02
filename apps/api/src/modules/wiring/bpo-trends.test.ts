import { describe, expect, it } from 'vitest';
import { buildTrends } from './bpo-trends';

describe('buildTrends', () => {
  const now = new Date('2026-12-02T10:00:00Z');
  const out = buildTrends(3, now, [{ day: '2026-12-01', total: 4, breached: 1 }], [{ day: '2026-12-02', avg: 87.46 }]);
  it('gives one point per day, oldest first', () => {
    expect(out.map((t) => t.key)).toEqual(['tickets', 'sla', 'qa']);
    expect(out[0]!.points.map((p) => p.date)).toEqual(['2026-11-30', '2026-12-01', '2026-12-02']);
  });
  it('counts quiet days as zero tickets but leaves ratios empty', () => {
    expect(out[0]!.points.map((p) => p.value)).toEqual([0, 4, 0]);
    expect(out[1]!.points.map((p) => p.value)).toEqual([null, 75, null]);
    expect(out[2]!.points.map((p) => p.value)).toEqual([null, null, 87.5]);
  });
});
