import { describe, expect, it } from 'vitest';
import { JourneyDefinition, SegmentRules, SequenceSettings, validateJourney, type JourneyStep } from './index';

const step = (id: string, type: JourneyStep['type'], extra: Partial<JourneyStep> = {}): JourneyStep => ({ id, type, settings: {}, ...extra });

describe('journey validation', () => {
  it('accepts a linear journey with a wait', () => {
    const def: JourneyDefinition = { start: 'a', steps: [step('a', 'send_email', { next: 'b' }), step('b', 'wait', { settings: { days: 2 }, next: 'c' }), step('c', 'send_sms')] };
    expect(validateJourney(def)).toEqual([]);
  });

  it('rejects duplicate ids, unknown targets and a missing start', () => {
    const def: JourneyDefinition = { start: 'zzz', steps: [step('a', 'send_email', { next: 'nope' }), step('a', 'send_sms')] };
    const errs = validateJourney(def);
    expect(errs).toEqual(expect.arrayContaining([expect.stringContaining('Duplicate step id'), expect.stringContaining('unknown step "nope"'), expect.stringContaining('no valid start')]));
  });

  it('requires conditions on branches and durations on waits', () => {
    const def: JourneyDefinition = { start: 'a', steps: [step('a', 'branch', { yes: 'b', no: 'b' }), step('b', 'wait'), step('c', 'wait_until_event')] };
    const errs = validateJourney(def);
    expect(errs.some((e) => e.includes('needs a condition'))).toBe(true);
    expect(errs.some((e) => e.includes('needs a duration'))).toBe(true);
    expect(errs.some((e) => e.includes('needs an event'))).toBe(true);
  });

  it('rejects a loop without a wait, allows one through a wait', () => {
    const spin: JourneyDefinition = { start: 'a', steps: [step('a', 'update_field', { next: 'b' }), step('b', 'update_field', { next: 'a' })] };
    expect(validateJourney(spin)).toContain('The journey loops without a wait step');
    const ok: JourneyDefinition = { start: 'a', steps: [step('a', 'send_email', { next: 'w' }), step('w', 'wait', { settings: { hours: 1 }, next: 'a' })] };
    expect(validateJourney(ok)).toEqual([]);
  });
});

describe('contracts', () => {
  it('fills segment rule defaults', () => {
    const r = SegmentRules.parse({});
    expect(r).toMatchObject({ filter: {}, related: [], activity: [], channel: 'email' });
  });

  it('rejects an unknown engagement kind', () => {
    expect(SegmentRules.safeParse({ activity: [{ kind: 'carrier_pigeon' }] }).success).toBe(false);
  });

  it('applies sequence setting defaults and validates quiet hours', () => {
    expect(SequenceSettings.parse({})).toMatchObject({ throttlePerMinute: 30, dailyLimitPerMailbox: 100 });
    expect(SequenceSettings.safeParse({ quietHours: { start: '9pm', end: '07:00' } }).success).toBe(false);
  });
});
