import { describe, expect, it } from 'vitest';
import { isQuietNow } from './quiet-hours';

const q = { on: true, from: '21:00', to: '07:00', weekends: false, urgent: true };
// 2026-12-02 is a Wednesday. Lagos is UTC+1 all year.
const at = (iso: string) => new Date(iso);

describe('isQuietNow', () => {
  it('is never quiet when switched off or unset', () => {
    expect(isQuietNow(undefined, 'Africa/Lagos', 'mention', at('2026-12-02T22:30:00+01:00'))).toBe(false);
    expect(isQuietNow({ ...q, on: false }, 'Africa/Lagos', 'mention', at('2026-12-02T22:30:00+01:00'))).toBe(false);
  });
  it('covers a window that crosses midnight, in the member time zone', () => {
    expect(isQuietNow(q, 'Africa/Lagos', 'mention', at('2026-12-02T22:30:00+01:00'))).toBe(true);
    expect(isQuietNow(q, 'Africa/Lagos', 'mention', at('2026-12-03T06:59:00+01:00'))).toBe(true);
    expect(isQuietNow(q, 'Africa/Lagos', 'mention', at('2026-12-03T07:00:00+01:00'))).toBe(false);
    expect(isQuietNow(q, 'Africa/Lagos', 'mention', at('2026-12-02T12:00:00+01:00'))).toBe(false);
    // 22:30 in Lagos is 16:30 in New York: not quiet there.
    expect(isQuietNow(q, 'America/New_York', 'mention', at('2026-12-02T22:30:00+01:00'))).toBe(false);
  });
  it('lets approvals and missed calls through unless urgent is off', () => {
    expect(isQuietNow(q, 'Africa/Lagos', 'approval.requested', at('2026-12-02T22:30:00+01:00'))).toBe(false);
    expect(isQuietNow({ ...q, urgent: false }, 'Africa/Lagos', 'call.missed', at('2026-12-02T22:30:00+01:00'))).toBe(true);
  });
  it('can pause all weekend', () => {
    expect(isQuietNow({ ...q, weekends: true }, 'Africa/Lagos', 'mention', at('2026-12-05T12:00:00+01:00'))).toBe(true);
    expect(isQuietNow(q, 'Africa/Lagos', 'mention', at('2026-12-05T12:00:00+01:00'))).toBe(false);
  });
});
