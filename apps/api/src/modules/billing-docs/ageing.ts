export const AGEING_BUCKETS = ['CURRENT', 'D1_30', 'D31_60', 'D61_90', 'D90_PLUS'] as const;
export type AgeingBucket = (typeof AGEING_BUCKETS)[number];

const DAY = 86_400_000;
const toDay = (d: string): number => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));

/** Whole days past due (negative when not yet due). */
export const daysOverdue = (dueDate: string, asOf: string): number => Math.floor((toDay(asOf) - toDay(dueDate)) / DAY);

export function bucketOf(dueDate: string | null, asOf: string): AgeingBucket {
  if (!dueDate) return 'CURRENT';
  const d = daysOverdue(dueDate, asOf);
  if (d <= 0) return 'CURRENT';
  if (d <= 30) return 'D1_30';
  if (d <= 60) return 'D31_60';
  if (d <= 90) return 'D61_90';
  return 'D90_PLUS';
}

export type AgeingInput = { invoiceId: string; companyId: string | null; dueDate: string | null; balanceMinor: bigint; currency: string };
export type AgeingRow = { companyId: string | null; currency: string; buckets: Record<AgeingBucket, string>; totalMinor: string };

/** Groups open balances per (account, currency) into ageing buckets. Money is never added across currencies. */
export function buildAgeing(items: AgeingInput[], asOf: string): { rows: AgeingRow[]; totals: Record<string, Record<AgeingBucket, string>> } {
  const empty = (): Record<AgeingBucket, bigint> => ({ CURRENT: 0n, D1_30: 0n, D31_60: 0n, D61_90: 0n, D90_PLUS: 0n });
  const byKey = new Map<string, { companyId: string | null; currency: string; b: Record<AgeingBucket, bigint> }>();
  const totals = new Map<string, Record<AgeingBucket, bigint>>();
  for (const i of items) {
    if (i.balanceMinor <= 0n) continue;
    const bucket = bucketOf(i.dueDate, asOf);
    const k = `${i.companyId ?? ''}|${i.currency}`;
    if (!byKey.has(k)) byKey.set(k, { companyId: i.companyId, currency: i.currency, b: empty() });
    byKey.get(k)!.b[bucket] += i.balanceMinor;
    if (!totals.has(i.currency)) totals.set(i.currency, empty());
    totals.get(i.currency)![bucket] += i.balanceMinor;
  }
  const str = (b: Record<AgeingBucket, bigint>) => Object.fromEntries(AGEING_BUCKETS.map((k) => [k, b[k].toString()])) as Record<AgeingBucket, string>;
  return {
    rows: [...byKey.values()].map((r) => ({ companyId: r.companyId, currency: r.currency, buckets: str(r.b), totalMinor: AGEING_BUCKETS.reduce((s, k) => s + r.b[k], 0n).toString() })),
    totals: Object.fromEntries([...totals].map(([c, b]) => [c, str(b)])),
  };
}

/** Due date from an issue date and payment terms. */
export function addDays(date: string, days: number): string {
  return new Date(toDay(date) + days * DAY).toISOString().slice(0, 10);
}
