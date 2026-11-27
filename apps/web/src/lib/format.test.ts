import { currencyDecimals, formatCurrency, formatDate, formatDateTime, formatMoney, formatNumber, formatRelative, localeWeekStart, minorToDecimal } from './format';

describe('format helpers', () => {
  it('formats NGN money from minor units with the naira sign', () => {
    expect(formatMoney({ amountMinor: '125000000', currencyCode: 'NGN' })).toBe('₦1,250,000.00');
    expect(formatCurrency(1250000)).toBe('₦1,250,000.00');
  });

  it('keeps bigint precision', () => {
    expect(minorToDecimal('9007199254740993', 2)).toBe('90071992547409.93');
    expect(formatMoney({ amountMinor: '9007199254740993', currencyCode: 'NGN' })).toBe('₦90,071,992,547,409.93');
    expect(minorToDecimal('5', 2)).toBe('0.05');
    expect(minorToDecimal('-1050', 2)).toBe('-10.50');
  });

  it('respects currency decimals', () => {
    expect(currencyDecimals('JPY')).toBe(0);
    expect(formatMoney({ amountMinor: '1500', currencyCode: 'JPY' })).toMatch(/1,500/);
  });

  it('formats numbers per locale', () => {
    expect(formatNumber(1234567.891, { locale: 'en', maximumFractionDigits: 1 })).toBe('1,234,567.9');
    expect(formatNumber(1234.5, { locale: 'fr' })).toMatch(/1\s234,5/);
    expect(formatNumber(12500, { compact: true })).toBe('13K');
  });

  it('falls back to en for unknown locales', () => {
    expect(formatNumber(1000, { locale: 'zz-invalid-xx' })).toBe('1,000');
  });

  it('formats dates in the given time zone', () => {
    const d = '2026-03-10T23:30:00Z';
    expect(formatDate(d, { locale: 'en', timeZone: 'Africa/Lagos' })).toBe('Mar 11, 2026');
    expect(formatDate(d, { locale: 'en', timeZone: 'America/New_York' })).toBe('Mar 10, 2026');
    expect(formatDateTime(d, { locale: 'en', timeZone: 'Africa/Lagos' })).toMatch(/12:30\sAM/);
  });

  it('formats relative time', () => {
    const now = new Date('2026-03-10T12:00:00Z');
    expect(formatRelative('2026-03-10T09:00:00Z', { locale: 'en', now })).toBe('3 hours ago');
    expect(formatRelative('2026-03-12T12:00:00Z', { locale: 'en', now })).toBe('in 2 days');
    expect(formatRelative('2026-03-10T12:00:00Z', { locale: 'en', now })).toBe('now');
  });

  it('derives week start from locale (US Sunday, GB/NG Monday)', () => {
    expect(localeWeekStart('en-US')).toBe(0);
    expect(localeWeekStart('en-GB')).toBe(1);
  });
});
