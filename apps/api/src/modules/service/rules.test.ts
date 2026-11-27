import { describe, expect, it } from 'vitest';
import { checkStatusChange, chooseMember, csatSummary, hasSkills, milestoneMinutes, npsSummary, raisePriority, stripReplyPrefixes, ticketNumberFromSubject, warnMinutes, type Candidate } from './rules';

const c = (memberId: string, o: Partial<Candidate> = {}): Candidate => ({ memberId, skills: [], lastAssignedAt: null, openCount: 0, ...o });

describe('chooseMember', () => {
  it('round robin prefers never-assigned, then the longest ago', () => {
    expect(chooseMember([c('a', { lastAssignedAt: '2026-11-30T10:00:00Z' }), c('b'), c('c', { lastAssignedAt: '2026-11-30T09:00:00Z' })], 'round_robin')).toBe('b');
    expect(chooseMember([c('a', { lastAssignedAt: '2026-11-30T10:00:00Z' }), c('c', { lastAssignedAt: '2026-11-30T09:00:00Z' })], 'round_robin')).toBe('c');
  });
  it('load based picks the fewest open tickets, ties by round robin', () => {
    expect(chooseMember([c('a', { openCount: 5 }), c('b', { openCount: 2 }), c('c', { openCount: 2, lastAssignedAt: '2026-11-30T09:00:00Z' })], 'load_based')).toBe('b');
    expect(chooseMember([c('a', { openCount: 2, lastAssignedAt: '2026-11-30T10:00:00Z' }), c('c', { openCount: 2, lastAssignedAt: '2026-11-30T09:00:00Z' })], 'load_based')).toBe('c');
  });
  it('filters by required skills (case-insensitive) and active flag', () => {
    const list = [c('a', { skills: ['Billing'] }), c('b', { skills: ['billing', 'hausa'] }), c('d', { skills: ['hausa'], isActive: false })];
    expect(chooseMember(list, 'round_robin', ['hausa'])).toBe('b');
    expect(chooseMember(list, 'round_robin', ['billing', 'hausa'])).toBe('b');
    expect(chooseMember(list, 'round_robin', ['yoruba'])).toBeNull();
  });
  it('manual mode and empty queues assign nobody', () => {
    expect(chooseMember([c('a')], 'manual')).toBeNull();
    expect(chooseMember([], 'round_robin')).toBeNull();
  });
  it('hasSkills with no requirements is true', () => expect(hasSkills([], [])).toBe(true));
});

describe('SLA sizing', () => {
  it('priority overrides win', () => {
    const m = { kind: 'first_response' as const, minutes: 60, byPriority: { urgent: 15 } };
    expect(milestoneMinutes(m, 'urgent')).toBe(15);
    expect(milestoneMinutes(m, 'normal')).toBe(60);
  });
  it('warns at a percentage of the target, never past it, never at zero', () => {
    expect(warnMinutes(100)).toBe(80);
    expect(warnMinutes(100, 50)).toBe(50);
    expect(warnMinutes(1)).toBe(1);
    expect(warnMinutes(10, 500)).toBe(10);
  });
  it('raises priority up to urgent', () => {
    expect(raisePriority('low')).toBe('normal');
    expect(raisePriority('urgent')).toBe('urgent');
  });
});

describe('status changes', () => {
  it('closed is final', () => expect(checkStatusChange('closed', 'open')).toMatch(/closed/));
  it('solved cannot return to new but can reopen', () => {
    expect(checkStatusChange('solved', 'new')).toBeTruthy();
    expect(checkStatusChange('solved', 'open')).toBeNull();
  });
  it('same status is a no-op', () => expect(checkStatusChange('closed', 'closed')).toBeNull());
});

describe('survey maths', () => {
  it('computes NPS', () => {
    expect(npsSummary([10, 9, 9, 8, 3])).toEqual({ responses: 5, promoters: 3, passives: 1, detractors: 1, nps: 40 });
    expect(npsSummary([]).nps).toBeNull();
  });
  it('computes CSAT', () => {
    expect(csatSummary([5, 4, 3, 1])).toEqual({ responses: 4, average: 3.25, satisfiedPct: 50 });
    expect(csatSummary([]).average).toBeNull();
  });
});

describe('email subject tokens', () => {
  it('finds the ticket number', () => {
    expect(ticketNumberFromSubject('Re: Printer broken [#123]')).toBe(123);
    expect(ticketNumberFromSubject('no token')).toBeNull();
  });
  it('strips reply prefixes and tokens', () => expect(stripReplyPrefixes('RE: Fwd: [#9] Printer')).toBe('Printer'));
});
