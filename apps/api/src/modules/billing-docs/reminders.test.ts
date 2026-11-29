import { describe, expect, it } from 'vitest';
import { termsDays, termsFromDays, termsLabel } from './payment-terms';
import { DEFAULT_SCHEDULE, dueNow, nextStep, normaliseSchedule, plan, stepKind, zonedInstant, type PlanInput } from './reminder-schedule';

const base: PlanInput = { schedule: DEFAULT_SCHEDULE, dueDate: '2026-11-23', issueDate: '2026-10-23', sentStepIds: new Set(), timeZone: 'Africa/Lagos' };

describe('payment terms', () => {
  it('maps codes to days', () => {
    expect(termsDays('NET_30')).toBe(30);
    expect(termsDays('DUE_ON_RECEIPT')).toBe(0);
    expect(termsDays('CUSTOM', 45)).toBe(45);
    expect(termsDays('CUSTOM')).toBeNull();
    expect(termsDays(null)).toBeNull();
  });
  it('finds the preset for a default number of days', () => {
    expect(termsFromDays(14).code).toBe('NET_14');
    expect(termsFromDays(21)).toEqual({ code: 'CUSTOM', days: 21 });
  });
  it('labels', () => {
    expect(termsLabel('NET_7')).toBe('Net 7');
    expect(termsLabel('CUSTOM', 45)).toBe('Net 45 days');
    expect(termsLabel('DUE_ON_RECEIPT')).toBe('Due on receipt');
  });
});

describe('reminder schedule', () => {
  it('sends at the hour in the workspace time zone', () => {
    expect(zonedInstant('2026-11-30', 9, 'Africa/Lagos').toISOString()).toBe('2026-11-30T08:00:00.000Z');
    expect(zonedInstant('2026-11-30', 9, 'UTC').toISOString()).toBe('2026-11-30T09:00:00.000Z');
    expect(zonedInstant('2026-11-30', 9, 'Not/AZone').toISOString()).toBe('2026-11-30T09:00:00.000Z');
  });
  it('plans the four default steps around the due date', () => {
    const days = plan(base).map((p) => p.at.toISOString().slice(0, 10));
    expect(days).toEqual(['2026-11-20', '2026-11-23', '2026-11-30', '2026-12-07']);
  });
  it('finds what is due now and what is next', () => {
    const now = new Date('2026-11-23T08:30:00Z');
    expect(dueNow({ ...base, sentStepIds: new Set(['before-3']) }, now).map((p) => p.step.id)).toEqual(['due']);
    expect(nextStep({ ...base, sentStepIds: new Set(['before-3', 'due']) }, now)?.step.id).toBe('late-7');
  });
  it('does not send a step that was missed by more than the catch-up window', () => {
    expect(dueNow(base, new Date('2026-11-25T08:30:00Z')).map((p) => p.step.id)).toEqual([]);
  });
  it('skips steps on or before the issue day', () => {
    const quick = plan({ ...base, issueDate: '2026-11-22' }).map((p) => p.step.id);
    expect(quick).not.toContain('before-3');
    expect(quick).toContain('due');
  });
  it('never repeats a step already sent', () => {
    expect(plan({ ...base, sentStepIds: new Set(['due']) }).map((p) => p.step.id)).not.toContain('due');
  });
  it('repairs submitted schedules', () => {
    const n = normaliseSchedule({ enabled: false, sendHour: 40, steps: [{ id: 'a', offsetDays: 3, channel: 'email' }, { id: 'a', offsetDays: 4, channel: 'email' }, { offsetDays: 2, channel: 'sms' }, { offsetDays: -1, channel: 'whatsapp' }] });
    expect(n.enabled).toBe(false);
    expect(n.sendHour).toBe(9);
    expect(n.steps.map((s) => s.offsetDays)).toEqual([-1, 3]);
    expect(normaliseSchedule(null)).toEqual(DEFAULT_SCHEDULE);
  });
  it('describes steps', () => {
    expect(stepKind(-3)).toEqual({ kind: 'before', days: 3 });
    expect(stepKind(0).kind).toBe('on');
    expect(stepKind(7)).toEqual({ kind: 'late', days: 7 });
  });
});
