import { userNumberFormat } from '@/lib/locale-defaults';
/** Small pure formatters for the Home widgets. */

export const fullMoney = (minor: string | number, currencyCode: string, locale: string): string =>
  userNumberFormat(locale, { style: 'currency', currency: currencyCode, currencyDisplay: 'narrowSymbol', maximumFractionDigits: 0 }).format(Number(minor) / 100);

/** "NEGOTIATION" -> "Negotiation". Stage labels live in object metadata; Home only has the stored value. */
export const stageLabel = (stage?: string): string => (stage ? stage.charAt(0) + stage.slice(1).toLowerCase().replace(/_/g, ' ') : '');

export const daysBetween = (from: Date, to: Date): number => Math.max(0, Math.floor((to.getTime() - from.getTime()) / 86_400_000));

/** 24-hour clock, the form the agenda and the design use. */
export const clock24 = (d: Date): string => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

/** "1:39:53" under two hours would need a live timer; the list shows whole minutes: "1h 39m", "18h 03m". */
export function timeLeft(ms: number): string {
  const m = Math.max(0, Math.floor(ms / 60_000));
  const h = Math.floor(m / 60);
  return `${h}h ${String(m % 60).padStart(2, '0')}m`;
}

export const initialsOf = (name: string): string =>
  name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p.charAt(0).toUpperCase()).join('');

/** Share of `whole` as a 0-100 number, 0 when there is no whole. */
export const pct = (part: number, whole: number): number => (whole > 0 ? Math.round((part / whole) * 100) : 0);

export type Slice = { won: number; commit: number; best: number; quota: number };
/** Team or personal quarter figures from cumulative forecast amounts (commit includes won, best case includes commit). */
export function sliceOf(rows: { forecast: { CLOSED: number; COMMIT: number; BEST_CASE: number }; quota: number | null }[]): Slice {
  return rows.reduce<Slice>((a, r) => ({ won: a.won + r.forecast.CLOSED, commit: a.commit + r.forecast.COMMIT, best: a.best + r.forecast.BEST_CASE, quota: a.quota + (r.quota ?? 0) }), { won: 0, commit: 0, best: 0, quota: 0 });
}

/** "NGN" -> "₦", "USD" -> "$"; the code itself when the locale has no short symbol. */
export function currencySymbol(code: string, locale = 'en'): string {
  try {
    const s = userNumberFormat(locale, { style: 'currency', currency: code, currencyDisplay: 'narrowSymbol', maximumFractionDigits: 0 }).format(0).replace(/[\d\s.,]/g, '');
    return s || code;
  } catch {
    return code;
  }
}
