import { describe, expect, it } from 'vitest';
import { computeSlots, tzOffsetMinutes, validateRules, zonedToUtc } from './availability';

const cfg = { timeZone: 'Africa/Lagos', rules: [{ day: 1, start: '09:00', end: '12:00' }], durationMinutes: 30, bufferBeforeMinutes: 0, bufferAfterMinutes: 0, minNoticeMinutes: 60, maxDaysAhead: 60 };
// Monday 2026-11-30, Lagos is UTC+1 (no DST)
const monday = new Date('2026-11-30T00:00:00Z');
const now = new Date('2026-11-27T10:00:00Z');

describe('time zones', () => {
  it('computes offsets incl. DST', () => {
    expect(tzOffsetMinutes('Africa/Lagos', new Date('2026-06-01T00:00:00Z'))).toBe(60);
    expect(tzOffsetMinutes('America/New_York', new Date('2026-07-01T12:00:00Z'))).toBe(-240);
    expect(tzOffsetMinutes('America/New_York', new Date('2026-12-01T12:00:00Z'))).toBe(-300);
    expect(zonedToUtc('2026-11-30', '09:00', 'Africa/Lagos').toISOString()).toBe('2026-11-30T08:00:00.000Z');
    expect(zonedToUtc('2026-07-01', '09:00', 'America/New_York').toISOString()).toBe('2026-07-01T13:00:00.000Z');
  });
});

describe('computeSlots', () => {
  const day = (c = cfg, busy: { start: Date; end: Date }[] = []) => computeSlots(c, busy, monday, new Date('2026-12-01T00:00:00Z'), now);

  it('generates slots inside availability in the host zone', () => {
    const s = day();
    expect(s).toHaveLength(6);
    expect(s[0]).toEqual({ start: '2026-11-30T08:00:00.000Z', end: '2026-11-30T08:30:00.000Z' });
    expect(s[5]!.end).toBe('2026-11-30T11:00:00.000Z');
  });

  it('removes busy periods and applies buffers', () => {
    const busy = [{ start: new Date('2026-11-30T09:00:00Z'), end: new Date('2026-11-30T09:30:00Z') }];
    expect(day(cfg, busy).map((x) => x.start.slice(11, 16))).toEqual(['08:00', '08:30', '09:30', '10:00', '10:30']);
    const buf = day({ ...cfg, bufferBeforeMinutes: 15, bufferAfterMinutes: 15 }, busy);
    // 08:30 touches the busy block with buffer; 09:30 too; first slot 08:00 ends 08:30 + 15 buffer overlaps 09:00? no -> kept
    expect(buf.map((x) => x.start.slice(11, 16))).toEqual(['08:00', '10:00', '10:30']);
  });

  it('honours minimum notice and horizon', () => {
    const soon = computeSlots(cfg, [], monday, new Date('2026-12-01T00:00:00Z'), new Date('2026-11-30T08:10:00Z'));
    expect(soon[0]!.start).toBe('2026-11-30T09:30:00.000Z'); // 08:10 + 60m notice -> 09:10, next slot 09:30
    const far = computeSlots({ ...cfg, maxDaysAhead: 1 }, [], monday, new Date('2026-12-01T00:00:00Z'), now);
    expect(far).toHaveLength(0);
  });

  it('returns nothing on days without rules', () => {
    expect(computeSlots(cfg, [], new Date('2026-12-01T00:00:00Z'), new Date('2026-12-02T00:00:00Z'), now)).toHaveLength(0);
  });
});

describe('validateRules', () => {
  it('accepts valid and rejects invalid rules', () => {
    expect(validateRules([{ day: 1, start: '09:00', end: '17:00' }])).toHaveLength(1);
    expect(() => validateRules([{ day: 7, start: '09:00', end: '17:00' }])).toThrow();
    expect(() => validateRules([{ day: 1, start: '17:00', end: '09:00' }])).toThrow();
    expect(() => validateRules('x')).toThrow();
  });
});
