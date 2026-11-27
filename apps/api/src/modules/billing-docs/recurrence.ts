export type Interval = 'WEEKLY' | 'MONTHLY' | 'QUARTERLY' | 'YEARLY';

const pad = (n: number): string => String(n).padStart(2, '0');
const daysInMonth = (y: number, m0: number): number => new Date(Date.UTC(y, m0 + 1, 0)).getUTCDate();

/**
 * Next bill date after `date`. Monthly-based intervals keep the anchor day where the month allows and clamp to month end
 * otherwise (Jan 31 -> Feb 28 -> Mar 31 when anchored on the 31st).
 */
export function nextBillDate(date: string, interval: Interval, count = 1, anchorDay?: number): string {
  const y = +date.slice(0, 4), m0 = +date.slice(5, 7) - 1, d = +date.slice(8, 10);
  if (interval === 'WEEKLY') return new Date(Date.UTC(y, m0, d + 7 * count)).toISOString().slice(0, 10);
  const months = (interval === 'MONTHLY' ? 1 : interval === 'QUARTERLY' ? 3 : 12) * count;
  const total = m0 + months;
  const ny = y + Math.floor(total / 12);
  const nm = ((total % 12) + 12) % 12;
  const day = Math.min(anchorDay ?? d, daysInMonth(ny, nm));
  return `${ny}-${pad(nm + 1)}-${pad(day)}`;
}
