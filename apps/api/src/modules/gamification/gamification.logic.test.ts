import { describe, expect, it } from 'vitest';
import { BadgeRuleSchema, metricFromRows, metricObject, rankMembers, windowRange } from './gamification.logic';

describe('gamification maths', () => {
  it('computes calendar windows (weeks start on Monday)', () => {
    const now = new Date('2026-11-27T15:00:00Z'); // Friday
    expect(windowRange('week', now).from.toISOString()).toBe('2026-11-23T00:00:00.000Z');
    expect(windowRange('month', now)).toEqual({ from: new Date('2026-11-01T00:00:00Z'), to: new Date('2026-12-01T00:00:00Z') });
    expect(windowRange('quarter', now).from.toISOString()).toBe('2026-10-01T00:00:00.000Z');
    expect(windowRange('today', now).to.toISOString()).toBe('2026-11-28T00:00:00.000Z');
    expect(windowRange('year', now).to.toISOString()).toBe('2027-01-01T00:00:00.000Z');
  });

  it('ranks with ties sharing a rank and ignores zero scores', () => {
    const r = rankMembers(new Map([['a', 50], ['b', 80], ['c', 50], ['d', 0], ['e', 10]]));
    expect(r.map((x) => [x.memberId, x.rank])).toEqual([['b', 1], ['a', 2], ['c', 2], ['e', 4]]);
  });

  const from = new Date('2026-11-01T00:00:00Z');
  const to = new Date('2026-12-01T00:00:00Z');
  const opps = [
    { stage: 'WON', closeDate: '2026-11-10', ownerId: 'a', amount: { amountMinor: 100 }, createdAt: '2026-10-01T00:00:00Z' },
    { stage: 'WON', closeDate: '2026-11-20', ownerId: 'a', amount: { amountMinor: 40 }, createdAt: '2026-11-02T00:00:00Z' },
    { stage: 'WON', closeDate: '2026-10-20', ownerId: 'b', amount: { amountMinor: 999 }, createdAt: '2026-10-02T00:00:00Z' },
    { stage: 'LOST', closeDate: '2026-11-12', ownerId: 'b', amount: { amountMinor: 5 }, createdAt: '2026-11-03T00:00:00Z' },
  ];

  it('derives per-member metrics from rows inside the window', () => {
    expect(metricFromRows('won_amount', opps, from, to)).toEqual(new Map([['a', 140]]));
    expect(metricFromRows('won_count', opps, from, to)).toEqual(new Map([['a', 2]]));
    expect(metricFromRows('deals_created', opps, from, to)).toEqual(new Map([['a', 1], ['b', 1]]));
    expect(metricFromRows('pipeline_created', opps, from, to).get('b')).toBe(5);
    expect(metricFromRows('tasks_completed', [{ status: 'DONE', assigneeId: 'x', updatedAt: '2026-11-05T00:00:00Z' }, { status: 'TODO', assigneeId: 'x', updatedAt: '2026-11-05T00:00:00Z' }], from, to)).toEqual(new Map([['x', 1]]));
    expect(metricObject('tasks_completed')).toBe('task');
    expect(metricObject('won_amount')).toBe('opportunity');
  });

  it('validates badge rules', () => {
    expect(BadgeRuleSchema.parse({ metric: 'won_count', threshold: 5 }).window).toBe('month');
    expect(BadgeRuleSchema.safeParse({ metric: 'nope', threshold: 5 }).success).toBe(false);
    expect(BadgeRuleSchema.safeParse({ metric: 'won_count', threshold: 0 }).success).toBe(false);
  });
});
