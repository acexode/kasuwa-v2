import { describe, expect, it } from 'vitest';
import { skillsWithLanguages, withinWorkingHours } from './profile-routing';

describe('profile routing', () => {
  it('adds profile languages to skills without duplicates', () => {
    expect(skillsWithLanguages(['billing', 'fr'], { languages: ['fr', 'ha'] })).toEqual(['billing', 'fr', 'ha']);
    expect(skillsWithLanguages(['a'], null)).toEqual(['a']);
  });

  it('treats missing hours as always available', () => {
    expect(withinWorkingHours(null, 'UTC')).toBe(true);
    expect(withinWorkingHours({ workingHours: { from: '09:00' } }, 'UTC')).toBe(true);
  });

  it('honours weekday hours in the member time zone', () => {
    const p = { workingHours: { days: 'weekdays' as const, from: '09:00', to: '17:00' } };
    // Wed 2026-12-02 10:00 UTC = 11:00 in Lagos (UTC+1)
    expect(withinWorkingHours(p, 'Africa/Lagos', new Date('2026-12-02T10:00:00Z'))).toBe(true);
    expect(withinWorkingHours(p, 'Africa/Lagos', new Date('2026-12-02T16:30:00Z'))).toBe(false); // 17:30 local
    expect(withinWorkingHours(p, 'UTC', new Date('2026-12-05T10:00:00Z'))).toBe(false); // Saturday
  });

  it('handles overnight shifts and weekends', () => {
    const night = { workingHours: { days: 'everyday' as const, from: '22:00', to: '06:00' } };
    expect(withinWorkingHours(night, 'UTC', new Date('2026-12-02T23:00:00Z'))).toBe(true);
    expect(withinWorkingHours(night, 'UTC', new Date('2026-12-02T05:00:00Z'))).toBe(true);
    expect(withinWorkingHours(night, 'UTC', new Date('2026-12-02T12:00:00Z'))).toBe(false);
    expect(withinWorkingHours({ workingHours: { days: 'weekends', from: '08:00', to: '12:00' } }, 'UTC', new Date('2026-12-06T09:00:00Z'))).toBe(true);
  });
});
