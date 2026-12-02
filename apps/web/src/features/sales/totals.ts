import { userNumberFormat } from '@/lib/locale-defaults';
import { currencyDecimals, formatMoney } from '@/lib/format';
import type { Totals } from './api';

/** "₦1,000.00 + $50.00" for a per-currency totals map; "–" when empty. */
export function formatTotals(totals: Totals | undefined, locale = 'en'): string {
  const parts = Object.entries(totals ?? {}).filter(([, v]) => v !== '0').map(([currencyCode, amountMinor]) => formatMoney({ amountMinor, currencyCode }, { locale }));
  return parts.length ? parts.join(' + ') : '–';
}

/** Stage keys a deal may move to in a pipeline board: every stage but the current one. */
export const moveTargets = <S extends { key: string }>(stages: S[], current: string): S[] => stages.filter((s) => s.key !== current);

/** Does moving a deal into this stage need a win/loss reason first? */
export const needsReason = (stage: { type: 'OPEN' | 'WON' | 'LOST' }): boolean => stage.type !== 'OPEN';

/** "₦86.0m", "₦4.3k", "₦950": the pipeline board's short money. Full precision goes in the title attribute. */
export function compactMoney(m: { amountMinor: string; currencyCode: string }, locale = 'en'): string {
  const decimals = currencyDecimals(m.currencyCode);
  const n = Number(m.amountMinor) / 10 ** decimals;
  const symbol = userNumberFormat(locale, { style: 'currency', currency: m.currencyCode, currencyDisplay: 'narrowSymbol' }).formatToParts(0).find((p) => p.type === 'currency')?.value ?? m.currencyCode;
  const abs = Math.abs(n);
  const body = abs >= 1e6 ? `${(abs / 1e6).toFixed(1)}m` : abs >= 1e3 ? `${(abs / 1e3).toFixed(1)}k` : abs.toFixed(0);
  return `${n < 0 ? '-' : ''}${symbol}${body}`;
}

/** Compact form of a per-currency totals map ("₦86.0m + $4.0k"); "–" when empty. */
export function compactTotals(totals: Totals | undefined, locale = 'en'): string {
  const parts = Object.entries(totals ?? {}).filter(([, v]) => v !== '0').map(([currencyCode, amountMinor]) => compactMoney({ amountMinor, currencyCode }, locale));
  return parts.length ? parts.join(' + ') : '–';
}

/** Adds per-currency totals maps together (minor units as BigInt, so no float drift). */
export function sumTotals(list: (Totals | undefined)[]): Totals {
  const out: Record<string, bigint> = {};
  for (const t of list) for (const [c, v] of Object.entries(t ?? {})) out[c] = (out[c] ?? 0n) + BigInt(v);
  return Object.fromEntries(Object.entries(out).map(([c, v]) => [c, v.toString()]));
}
