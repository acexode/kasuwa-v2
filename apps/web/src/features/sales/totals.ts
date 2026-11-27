import { formatMoney } from '@/lib/format';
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
