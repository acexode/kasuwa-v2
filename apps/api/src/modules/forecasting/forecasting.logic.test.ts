import { describe, expect, it } from 'vitest';
import { findPeriod, standardYear, validateCustom, weekYear } from './fiscal.logic';
import {
  addAmounts, attainment, buildRoleRows, callAccuracy, categoryOf, cumulative, DEFAULT_STAGE_MAP, descendantRoles, latestAdjustments, parseQuotaRows, rollupByRole, sumByOwner, teamTotals, zero,
} from './forecast.logic';

describe('fiscal calendars', () => {
  it('builds a calendar-year fiscal year with 4 quarters and 12 periods', () => {
    const p = standardYear(2026, 1);
    expect(p.filter((x) => x.kind === 'QUARTER')).toHaveLength(4);
    expect(p.filter((x) => x.kind === 'PERIOD')).toHaveLength(12);
    expect(p[0]).toMatchObject({ kind: 'YEAR', startsOn: '2026-01-01', endsOn: '2026-12-31' });
    expect(p.find((x) => x.name === 'FY2026 Q4')).toMatchObject({ startsOn: '2026-10-01', endsOn: '2026-12-31' });
  });

  it('names an April-start year after the year it ends in', () => {
    const p = standardYear(2027, 4);
    expect(p[0]).toMatchObject({ startsOn: '2026-04-01', endsOn: '2027-03-31' });
    expect(p.find((x) => x.kind === 'QUARTER' && x.number === 1)).toMatchObject({ startsOn: '2026-04-01', endsOn: '2026-06-30' });
    expect(p.find((x) => x.kind === 'QUARTER' && x.number === 4)).toMatchObject({ endsOn: '2027-03-31' });
  });

  it('builds a 4-4-5 week calendar of 52 weeks with contiguous periods', () => {
    const p = weekYear(2026, '2026-01-05', '4-4-5');
    const periods = p.filter((x) => x.kind === 'PERIOD');
    expect(periods).toHaveLength(12);
    expect(periods.slice(0, 3).map((x) => (Date.parse(x.endsOn) - Date.parse(x.startsOn)) / 86_400_000 + 1)).toEqual([28, 28, 35]);
    expect(p.find((x) => x.kind === 'YEAR')).toMatchObject({ startsOn: '2026-01-05', endsOn: '2027-01-03' });
    for (let i = 1; i < periods.length; i++) expect(Date.parse(periods[i]!.startsOn) - Date.parse(periods[i - 1]!.endsOn)).toBe(86_400_000);
  });

  it('rejects overlapping or inverted custom periods', () => {
    const base = { fiscalYear: 2026, kind: 'QUARTER' as const };
    expect(validateCustom([{ ...base, number: 1, name: 'a', startsOn: '2026-01-01', endsOn: '2026-03-31' }, { ...base, number: 2, name: 'b', startsOn: '2026-03-31', endsOn: '2026-06-30' }])).toHaveLength(1);
    expect(validateCustom([{ ...base, number: 1, name: 'a', startsOn: '2026-03-01', endsOn: '2026-01-01' }])).toHaveLength(1);
    expect(validateCustom([{ ...base, number: 1, name: 'a', startsOn: '2026-01-01', endsOn: '2026-03-31' }, { ...base, number: 2, name: 'b', startsOn: '2026-04-01', endsOn: '2026-06-30' }])).toEqual([]);
  });

  it('finds the period containing a date', () => {
    const p = standardYear(2026, 1);
    expect(findPeriod(p, 'QUARTER', '2026-11-27')?.name).toBe('FY2026 Q4');
    expect(findPeriod(p, 'QUARTER', '2027-01-01')).toBeUndefined();
  });
});

const opp = (stage: string, amountMinor: number, ownerId: string | null) => ({ stage, amount: { amountMinor, currencyCode: 'NGN' }, ownerId });

describe('forecast maths', () => {
  it('maps stages to categories and omits lost deals', () => {
    expect(categoryOf('NEGOTIATION', DEFAULT_STAGE_MAP)).toBe('COMMIT');
    expect(categoryOf('LOST', DEFAULT_STAGE_MAP)).toBeNull();
    expect(categoryOf('UNKNOWN', DEFAULT_STAGE_MAP)).toBeNull();
  });

  it('sums by owner and category, including unowned deals', () => {
    const m = sumByOwner([opp('WON', 100, 'a'), opp('WON', 50, 'a'), opp('PROPOSAL', 30, 'a'), opp('LOST', 999, 'a'), opp('QUALIFICATION', 7, null)], DEFAULT_STAGE_MAP, { amount: 'amount', owner: 'ownerId' });
    expect(m.get('a')).toEqual({ PIPELINE: 0, BEST_CASE: 30, COMMIT: 0, CLOSED: 150 });
    expect(m.get(null)?.PIPELINE).toBe(7);
  });

  it('makes categories cumulative (commit includes closed)', () => {
    expect(cumulative({ PIPELINE: 5, BEST_CASE: 10, COMMIT: 20, CLOSED: 40 })).toEqual({ CLOSED: 40, COMMIT: 60, BEST_CASE: 70, PIPELINE: 75 });
  });

  it('rolls members up the role hierarchy and reports unassigned amounts', () => {
    const roles = [{ id: 'vp', label: 'VP', parentId: null }, { id: 'mgr', label: 'Manager', parentId: 'vp' }, { id: 'rep', label: 'Rep', parentId: 'mgr' }];
    const members = [{ id: 'm1', name: 'Rep 1', roleId: 'rep' }, { id: 'm2', name: 'Rep 2', roleId: 'rep' }, { id: 'boss', name: 'Boss', roleId: 'mgr' }, { id: 'ghost', name: 'No role', roleId: null }];
    const own = sumByOwner([opp('WON', 100, 'm1'), opp('WON', 200, 'm2'), opp('NEGOTIATION', 50, 'boss'), opp('WON', 5, 'ghost'), opp('WON', 1, 'gone'), opp('WON', 2, null)], DEFAULT_STAGE_MAP, { amount: 'amount', owner: 'ownerId' });
    const { roots, unassigned } = rollupByRole(roles, members, own);
    const vp = roots[0]!;
    expect(vp.total.CLOSED).toBe(300);
    expect(vp.children[0]!.total).toEqual({ PIPELINE: 0, BEST_CASE: 0, COMMIT: 50, CLOSED: 300 });
    expect(vp.children[0]!.children[0]!.members.map((m) => m.name)).toEqual(['Rep 1', 'Rep 2']);
    expect(unassigned.CLOSED).toBe(8);
  });

  it('finds descendants and the latest adjustment per member and category', () => {
    const roles = [{ id: 'a', label: 'a', parentId: null }, { id: 'b', label: 'b', parentId: 'a' }, { id: 'c', label: 'c', parentId: 'b' }, { id: 'x', label: 'x', parentId: null }];
    expect([...descendantRoles(roles, 'a')].sort()).toEqual(['a', 'b', 'c']);
    const latest = latestAdjustments([
      { subjectMemberId: 'm', category: 'COMMIT', amountMinor: 10, createdAt: '2026-01-01' },
      { subjectMemberId: 'm', category: 'COMMIT', amountMinor: 25, createdAt: '2026-02-01' },
      { subjectMemberId: 'm', category: 'CLOSED', amountMinor: 5, createdAt: '2026-01-01' },
    ]);
    expect(latest.get('m|COMMIT')).toBe(25);
    expect(latest.get('m|CLOSED')).toBe(5);
  });

  it('computes attainment and handles missing quotas', () => {
    expect(attainment(75, 100)).toBe(75);
    expect(attainment(1, 3)).toBe(33.3);
    expect(attainment(10, null)).toBeNull();
    expect(attainment(10, 0)).toBeNull();
    expect(addAmounts(zero(), zero())).toEqual(zero());
  });
});

describe('buildRoleRows and teamTotals', () => {
  const a = (CLOSED: number, COMMIT: number, BEST_CASE: number, PIPELINE: number) => ({ CLOSED, COMMIT, BEST_CASE, PIPELINE });
  const org = {
    roles: [{ id: 'mgr', label: 'Manager', parentId: null }, { id: 'rep', label: 'Rep', parentId: 'mgr' }],
    members: [{ id: 'boss', name: 'Boss', roleId: 'mgr' }, { id: 'r1', name: 'R1', roleId: 'rep' }, { id: 'r2', name: 'R2', roleId: 'rep' }],
  };
  const own = new Map<string | null, ReturnType<typeof a>>([['boss', a(10, 0, 0, 0)], ['r1', a(100, 50, 20, 5)], ['r2', a(40, 10, 0, 0)]]);
  const quotas = [{ ownerType: 'USER', ownerId: 'r1', territoryId: null, amountMinor: '300' }, { ownerType: 'USER', ownerId: 'r2', territoryId: null, amountMinor: '200' }];

  it('rolls reports up to the manager and derives the manager quota', () => {
    const { rows } = buildRoleRows(org, own, quotas, []);
    const boss = rows.find((r) => r.memberId === 'boss')!;
    expect(boss.rollup.CLOSED).toBe(150);
    expect(boss.forecast.COMMIT).toBe(150 + 60);
    expect(boss.quota).toBe(500);
    expect(boss.quotaDerived).toBe(true);
  });

  it('applies the latest manager adjustment per category', () => {
    const adj = [
      { subjectMemberId: 'r1', category: 'COMMIT' as const, amountMinor: 70, createdAt: '2026-01-01' },
      { subjectMemberId: 'r1', category: 'COMMIT' as const, amountMinor: 90, createdAt: '2026-02-01' },
    ];
    const r1 = buildRoleRows(org, own, quotas, adj).rows.find((r) => r.memberId === 'r1')!;
    expect(r1.adjusted.COMMIT).toBe(90);
    expect(r1.forecast.COMMIT).toBe(100 + 90);
    expect(r1.adjustedCategories).toEqual(['COMMIT']);
  });

  it('totals a hierarchy from each person once, and a flat team from their forecasts including adjustments', () => {
    const t = teamTotals(buildRoleRows(org, own, quotas, []).rows);
    expect(t).toEqual({ quota: 500, closed: 150, commit: 210, bestCase: 230, pipeline: 5 });
    const flatOrg = { roles: [], members: org.members.map((m) => ({ ...m, roleId: null })) };
    const adj = [{ subjectMemberId: 'r1', category: 'COMMIT' as const, amountMinor: 90, createdAt: '2026-02-01' }];
    const flat = teamTotals(buildRoleRows(flatOrg, own, quotas, adj).rows);
    expect(flat.commit).toBe(10 + (100 + 90) + (40 + 10));
  });
});

describe('call accuracy and quota import (W23-B)', () => {
  const now = new Date('2026-12-30T12:00:00Z');
  const d = (days: number) => new Date(now.getTime() - days * 86_400_000);
  it('scores last week\'s call as the smaller over the larger', () => {
    const log = [
      { memberId: 'a', callMinor: 1000, closedMinor: 200, submittedAt: d(10) }, // expected 800
      { memberId: 'a', callMinor: 1200, closedMinor: 200, submittedAt: d(8) }, // latest in window: expected 1000
      { memberId: 'b', callMinor: 500, closedMinor: 0, submittedAt: d(2) }, // too recent: ignored
    ];
    const r = callAccuracy(log, new Map([['a', 700], ['b', 900]]), now);
    expect(r).toMatchObject({ expectedMinor: 1000, actualMinor: 500, pct: 50, members: 1 });
  });
  it('is null when nothing was called', () => {
    expect(callAccuracy([], new Map(), now).pct).toBeNull();
  });
  it('parses quota rows and reports bad lines', () => {
    const r = parseQuotaRows([['Amount', 'Email'], ['1,500.50', 'A@x.com'], ['x', 'b@x.com'], ['10', 'nope'], ['5', 'a@x.com']]);
    expect(r.rows).toEqual([{ email: 'a@x.com', amountMinor: 150050 }]);
    expect(r.errors.map((e) => e.line)).toEqual([3, 4, 5]);
    expect(parseQuotaRows([['name']]).errors).toHaveLength(1);
  });
});
