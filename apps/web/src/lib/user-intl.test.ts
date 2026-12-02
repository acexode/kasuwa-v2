import { afterEach, describe, expect, it } from 'vitest';
import { installLocaleDefaults, userDateTimeFormat, userNumberFormat } from './locale-defaults';

let off: (() => void) | undefined;
afterEach(() => off?.());
const at = new Date('2026-03-04T15:05:00Z');

describe('explicit-locale formatters follow the user settings', () => {
  it('applies time zone and 24h clock to Intl.DateTimeFormat calls', () => {
    off = installLocaleDefaults(() => ({ locale: 'en', timeZone: 'Africa/Lagos', timeFormat: '24h' }));
    expect(userDateTimeFormat('en-GB', { timeStyle: 'short' }).format(at)).toBe('16:05');
    expect(at.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })).toBe('16:05');
  });

  it('keeps an explicit time zone and leaves technical locales alone', () => {
    off = installLocaleDefaults(() => ({ locale: 'en', timeZone: 'Africa/Lagos', dateFormat: 'dmy' }));
    expect(userDateTimeFormat('en-CA', { timeZone: 'UTC', dateStyle: 'short' }).format(at)).toBe('2026-03-04');
    expect(userDateTimeFormat('en-GB', { timeStyle: 'short', timeZone: 'UTC', hour12: false }).format(at)).toBe('15:05');
  });

  it('applies the date order to date-style calls', () => {
    off = installLocaleDefaults(() => ({ locale: 'en', timeZone: 'UTC', dateFormat: 'ymd' }));
    expect(userDateTimeFormat('en', { dateStyle: 'short' }).format(at)).toBe('2026-03-04');
  });

  it('applies number separators', () => {
    off = installLocaleDefaults(() => ({ locale: 'en', numberFormat: 'dot-comma' }));
    expect(userNumberFormat('en-NG').format(1234.5)).toBe('1.234,5');
    expect((1234.5).toLocaleString('en-US')).toBe('1.234,5');
  });

  it('does nothing to number formats on auto', () => {
    off = installLocaleDefaults(() => ({ locale: 'en', numberFormat: 'auto' }));
    expect(userNumberFormat('de-DE').format(1234.5)).toBe('1.234,5');
  });
});
