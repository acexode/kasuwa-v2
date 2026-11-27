import { describe, expect, it } from 'vitest';
import { addBusinessMinutes, ALWAYS_OPEN, businessMinutesBetween, isOpen, nextOpen, parseHm, weeklyFromInput, zonedToUtc, type BusinessCalendar } from './business-time';
import { easterSunday, nigeriaHolidays } from './holidays';

const weekdays = { mon: [['09:00', '17:00']], tue: [['09:00', '17:00']], wed: [['09:00', '17:00']], thu: [['09:00', '17:00']], fri: [['09:00', '17:00']] } as Parameters<typeof weeklyFromInput>[0];
const lagos = (holidays: BusinessCalendar['holidays'] = new Map()): BusinessCalendar => ({ timeZone: 'Africa/Lagos', weekly: weeklyFromInput(weekdays), holidays });
// Lagos is UTC+1 all year: 09:00 local = 08:00Z
const at = (iso: string): Date => new Date(iso);

describe('business time: Lagos Mon-Fri 09:00-17:00', () => {
  const cal = lagos();
  it('knows when it is open', () => {
    expect(isOpen(cal, at('2026-11-30T08:00:00Z'))).toBe(true); // Monday 09:00
    expect(isOpen(cal, at('2026-11-30T07:59:00Z'))).toBe(false);
    expect(isOpen(cal, at('2026-11-30T16:00:00Z'))).toBe(false); // 17:00 is closed (end exclusive)
    expect(isOpen(cal, at('2026-11-28T10:00:00Z'))).toBe(false); // Saturday
  });
  it('adds minutes inside a day', () => {
    expect(addBusinessMinutes(cal, at('2026-11-30T09:00:00Z'), 60).toISOString()).toBe('2026-11-30T10:00:00.000Z');
  });
  it('rolls over the evening to the next morning', () => {
    // Monday 16:30 local + 60min = Tuesday 09:30 local
    expect(addBusinessMinutes(cal, at('2026-11-30T15:30:00Z'), 60).toISOString()).toBe('2026-12-01T08:30:00.000Z');
  });
  it('skips the weekend', () => {
    // Friday 16:00 local + 120 = Monday 10:00 local
    expect(addBusinessMinutes(cal, at('2026-12-04T15:00:00Z'), 120).toISOString()).toBe('2026-12-07T09:00:00.000Z');
  });
  it('starts counting at the next opening when started while closed', () => {
    // Saturday noon + 30 = Monday 09:30 local
    expect(addBusinessMinutes(cal, at('2026-11-28T11:00:00Z'), 30).toISOString()).toBe('2026-11-30T08:30:00.000Z');
  });
  it('lands exactly on closing time without spilling over', () => {
    expect(addBusinessMinutes(cal, at('2026-11-30T08:00:00Z'), 480).toISOString()).toBe('2026-11-30T16:00:00.000Z');
  });
  it('handles multi-day durations (3 working days = 1440 min)', () => {
    expect(addBusinessMinutes(cal, at('2026-11-30T08:00:00Z'), 1440).toISOString()).toBe('2026-12-02T16:00:00.000Z');
  });
  it('zero minutes returns start if open, else next opening', () => {
    expect(addBusinessMinutes(cal, at('2026-11-30T10:00:00Z'), 0).toISOString()).toBe('2026-11-30T10:00:00.000Z');
    expect(addBusinessMinutes(cal, at('2026-11-29T10:00:00Z'), 0).toISOString()).toBe('2026-11-30T08:00:00.000Z');
  });
  it('rejects negative minutes', () => {
    expect(() => addBusinessMinutes(cal, new Date(), -1)).toThrow();
  });
  it('counts business minutes between instants', () => {
    expect(businessMinutesBetween(cal, at('2026-11-30T08:00:00Z'), at('2026-11-30T10:00:00Z'))).toBe(120);
    // Fri 16:00 local -> Mon 10:00 local = 60 + 60
    expect(businessMinutesBetween(cal, at('2026-12-04T15:00:00Z'), at('2026-12-07T09:00:00Z'))).toBe(120);
    expect(businessMinutesBetween(cal, at('2026-11-28T00:00:00Z'), at('2026-11-29T23:00:00Z'))).toBe(0);
    expect(businessMinutesBetween(cal, at('2026-11-30T10:00:00Z'), at('2026-11-30T09:00:00Z'))).toBe(0);
  });
  it('addBusinessMinutes and businessMinutesBetween are inverses', () => {
    const start = at('2026-12-03T14:17:00Z');
    for (const m of [1, 45, 480, 1000, 5000]) {
      const end = addBusinessMinutes(cal, start, m);
      expect(businessMinutesBetween(cal, start, end)).toBe(m);
    }
  });
  it('nextOpen returns the instant itself when open', () => {
    expect(nextOpen(cal, at('2026-11-30T10:00:00Z')).toISOString()).toBe('2026-11-30T10:00:00.000Z');
    expect(nextOpen(cal, at('2026-11-30T16:30:00Z')).toISOString()).toBe('2026-12-01T08:00:00.000Z');
  });
});

describe('holidays and split shifts', () => {
  it('closes on a full-day holiday', () => {
    const cal = lagos(new Map([['2026-12-01', { closed: true }]]));
    // Monday 16:30 local + 60min: Tuesday closed, so Wednesday 09:30 local
    expect(addBusinessMinutes(cal, at('2026-11-30T15:30:00Z'), 60).toISOString()).toBe('2026-12-02T08:30:00.000Z');
    expect(businessMinutesBetween(cal, at('2026-12-01T00:00:00Z'), at('2026-12-01T23:00:00Z'))).toBe(0);
  });
  it('closes early on a half day', () => {
    const cal = lagos(new Map([['2026-12-24', { closed: false, closesAtMin: 12 * 60 }]]));
    expect(isOpen(cal, at('2026-12-24T11:30:00Z'))).toBe(false); // 12:30 local
    expect(businessMinutesBetween(cal, at('2026-12-24T00:00:00Z'), at('2026-12-24T23:00:00Z'))).toBe(180);
  });
  it('supports split shifts with a lunch break', () => {
    const cal: BusinessCalendar = { timeZone: 'Africa/Lagos', weekly: weeklyFromInput({ mon: [['09:00', '12:00'], ['13:00', '17:00']] }), holidays: new Map() };
    // Monday 11:00 local + 120 = 1h before lunch + 1h after = 14:00 local
    expect(addBusinessMinutes(cal, at('2026-11-30T10:00:00Z'), 120).toISOString()).toBe('2026-11-30T13:00:00.000Z');
  });
  it('a calendar with no hours never loops forever', () => {
    const cal: BusinessCalendar = { timeZone: 'UTC', weekly: weeklyFromInput({}), holidays: new Map() };
    const s = at('2026-11-30T10:00:00Z');
    expect(addBusinessMinutes(cal, s, 60).getTime()).toBe(s.getTime());
  });
  it('24x7 calendar is plain arithmetic', () => {
    expect(addBusinessMinutes(ALWAYS_OPEN(), at('2026-11-28T23:30:00Z'), 60).toISOString()).toBe('2026-11-29T00:30:00.000Z');
  });
});

describe('time zones with DST', () => {
  const ny: BusinessCalendar = { timeZone: 'America/New_York', weekly: weeklyFromInput(weekdays), holidays: new Map() };
  it('converts local wall time across the spring-forward gap', () => {
    // 2026-03-08 is the US spring-forward Sunday. Monday 09:00 EDT = 13:00Z; the previous Friday 09:00 EST = 14:00Z.
    expect(zonedToUtc(2026, 3, 9, 540, 'America/New_York').toISOString()).toBe('2026-03-09T13:00:00.000Z');
    expect(zonedToUtc(2026, 3, 6, 540, 'America/New_York').toISOString()).toBe('2026-03-06T14:00:00.000Z');
  });
  it('a Friday 16:00 + 2h crosses DST and lands Monday 10:00 local', () => {
    const fri1600est = zonedToUtc(2026, 3, 6, 16 * 60, 'America/New_York');
    expect(addBusinessMinutes(ny, fri1600est, 120).toISOString()).toBe(zonedToUtc(2026, 3, 9, 10 * 60, 'America/New_York').toISOString());
  });
});

describe('parsing', () => {
  it('parses HH:MM', () => {
    expect(parseHm('09:30')).toBe(570);
    expect(parseHm('24:00')).toBe(1440);
    expect(() => parseHm('9.30')).toThrow();
    expect(() => parseHm('10:75')).toThrow();
  });
  it('rejects reversed windows', () => {
    expect(() => weeklyFromInput({ mon: [['17:00', '09:00']] })).toThrow();
  });
});

describe('nigerian holidays', () => {
  it('computes Easter', () => {
    expect(easterSunday(2026)).toEqual({ m: 4, d: 5 });
    expect(easterSunday(2025)).toEqual({ m: 4, d: 20 });
  });
  it('lists the 2026 public holidays and observes weekends on Monday', () => {
    const h = Object.fromEntries(nigeriaHolidays(2026).map((x) => [x.name, x.date]));
    expect(h['Good Friday']).toBe('2026-04-03');
    expect(h['Easter Monday']).toBe('2026-04-06');
    expect(h["Workers' Day"]).toBe('2026-05-01'); // Friday
    expect(h['Democracy Day']).toBe('2026-06-12'); // Friday
    expect(h['Independence Day']).toBe('2026-10-01'); // Thursday
    expect(h['Christmas Day']).toBe('2026-12-25'); // Friday
    expect(h['Boxing Day']).toBe('2026-12-28'); // Saturday -> Monday
  });
  it('never produces two holidays on the same day', () => {
    for (const y of [2025, 2026, 2027, 2028, 2029, 2030]) {
      const d = nigeriaHolidays(y).map((x) => x.date);
      expect(new Set(d).size).toBe(d.length);
    }
  });
});
