import type { Money } from './contracts';

/**
 * Formatting helpers. All are pure and take explicit options; components get the user's
 * preferences from `usePreferences()` (see lib/preferences.tsx) via `useFormat()`.
 */
export type DateFormatPref = 'auto' | 'dmy' | 'mdy' | 'ymd';
export type TimeFormatPref = 'auto' | '12h' | '24h';
export type NumberFormatPref = 'auto' | 'comma-dot' | 'dot-comma' | 'space-comma' | 'apostrophe-dot';
export type FormatOptions = { locale?: string; timeZone?: string; dateFormat?: DateFormatPref; timeFormat?: TimeFormatPref; numberFormat?: NumberFormatPref };

/** Locale whose digit grouping and decimal mark implement each explicit number-format preference. */
export const NUMBER_LOCALES: Record<Exclude<NumberFormatPref, 'auto'>, string> = { 'comma-dot': 'en-US', 'dot-comma': 'de-DE', 'space-comma': 'fr-FR', 'apostrophe-dot': 'de-CH' };
export const numLocale = (o: FormatOptions) => (o.numberFormat && o.numberFormat !== 'auto' ? NUMBER_LOCALES[o.numberFormat] : safeLocale(o.locale));
const hour12 = (o: FormatOptions) => (o.timeFormat === '12h' ? true : o.timeFormat === '24h' ? false : undefined);

const safeLocale = (l?: string) => {
  const loc = l ?? 'en';
  try {
    return Intl.NumberFormat.supportedLocalesOf(loc).length ? loc : 'en';
  } catch {
    return 'en';
  }
};

export function formatNumber(n: number, o: FormatOptions & { maximumFractionDigits?: number; compact?: boolean } = {}) {
  return new Intl.NumberFormat(numLocale(o), {
    maximumFractionDigits: o.maximumFractionDigits,
    notation: o.compact ? 'compact' : 'standard',
  }).format(n);
}

/** Minor-unit string ("125000000") to a plain decimal string ("1250000.00") using BigInt: no float drift. */
export function minorToDecimal(minor: string, decimals: number): string {
  const neg = minor.startsWith('-');
  const digits = (neg ? minor.slice(1) : minor).padStart(decimals + 1, '0');
  const whole = digits.slice(0, digits.length - decimals);
  const frac = digits.slice(digits.length - decimals);
  return `${neg ? '-' : ''}${whole}${decimals ? `.${frac}` : ''}`;
}

/** Decimals for a currency according to the runtime's CLDR data (NGN 2, JPY 0, ...). */
export const currencyDecimals = (code: string) => new Intl.NumberFormat('en', { style: 'currency', currency: code }).resolvedOptions().maximumFractionDigits ?? 2;

/** Money value from the API ({ amountMinor, currencyCode }) -> "₦1,250,000.00". */
export function formatMoney(m: Money, o: FormatOptions = {}) {
  const decimals = currencyDecimals(m.currencyCode);
  // NumberFormat.format accepts decimal strings (ES2023 Intl.NumberFormat v3), keeping full precision.
  return new Intl.NumberFormat(numLocale(o), { style: 'currency', currency: m.currencyCode, currencyDisplay: 'narrowSymbol' }).format(
    minorToDecimal(m.amountMinor, decimals) as unknown as number,
  );
}

/** Convenience for plain numbers in a currency (default NGN). */
export function formatCurrency(amount: number, currency = 'NGN', o: FormatOptions = {}) {
  return new Intl.NumberFormat(numLocale(o), { style: 'currency', currency, currencyDisplay: 'narrowSymbol' }).format(amount);
}

const toDate = (d: Date | string | number) => (d instanceof Date ? d : new Date(d));

const pad = (n: string) => n.padStart(2, '0');

export function formatDate(d: Date | string | number, o: FormatOptions & { style?: 'short' | 'medium' | 'long' } = {}) {
  const style = o.style ?? 'medium';
  const loc = safeLocale(o.locale);
  if (!o.dateFormat || o.dateFormat === 'auto') return new Intl.DateTimeFormat(loc, { dateStyle: style, timeZone: o.timeZone }).format(toDate(d));
  // Explicit order: build from parts so month names still follow the UI language.
  // Year-first is always numeric (ISO style); the other orders keep month names for medium and long.
  const named = style !== 'short' && o.dateFormat !== 'ymd';
  const parts = new Intl.DateTimeFormat(loc, { day: 'numeric', month: named ? (style === 'long' ? 'long' : 'short') : 'numeric', year: 'numeric', timeZone: o.timeZone }).formatToParts(toDate(d));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  const day = named ? get('day') : pad(get('day'));
  const month = named ? get('month') : pad(get('month'));
  const year = get('year');
  if (o.dateFormat === 'ymd') return `${year}-${month}-${day}`;
  if (o.dateFormat === 'mdy') return named ? `${month} ${day}, ${year}` : `${month}/${day}/${year}`;
  return named ? `${day} ${month} ${year}` : `${day}/${month}/${year}`;
}

export function formatTime(d: Date | string | number, o: FormatOptions = {}) {
  return new Intl.DateTimeFormat(safeLocale(o.locale), { timeStyle: 'short', hour12: hour12(o), timeZone: o.timeZone }).format(toDate(d));
}

export function formatDateTime(d: Date | string | number, o: FormatOptions & { style?: 'short' | 'medium' } = {}) {
  const auto = (!o.dateFormat || o.dateFormat === 'auto') && (!o.timeFormat || o.timeFormat === 'auto');
  if (auto) return new Intl.DateTimeFormat(safeLocale(o.locale), { dateStyle: o.style ?? 'medium', timeStyle: 'short', timeZone: o.timeZone }).format(toDate(d));
  return `${formatDate(d, o)} ${formatTime(d, o)}`;
}

const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ['year', 31536000], ['month', 2592000], ['week', 604800], ['day', 86400], ['hour', 3600], ['minute', 60], ['second', 1],
];

/** "3 hours ago" / "in 2 days". `now` is injectable for tests. */
export function formatRelative(d: Date | string | number, o: FormatOptions & { now?: Date } = {}) {
  const diff = (toDate(d).getTime() - (o.now ?? new Date()).getTime()) / 1000;
  const rtf = new Intl.RelativeTimeFormat(safeLocale(o.locale), { numeric: 'auto' });
  for (const [unit, secs] of UNITS) {
    if (Math.abs(diff) >= secs || unit === 'second') return rtf.format(Math.round(diff / secs), unit);
  }
  return '';
}

/** First day of week (0 = Sunday ... 6 = Saturday) from the runtime's locale data; Monday fallback. */
export function localeWeekStart(locale: string): number {
  try {
    const info = new Intl.Locale(locale) as Intl.Locale & { getWeekInfo?: () => { firstDay: number }; weekInfo?: { firstDay: number } };
    const first = (info.getWeekInfo?.() ?? info.weekInfo)?.firstDay;
    return first === undefined ? 1 : first % 7;
  } catch {
    return 1;
  }
}
