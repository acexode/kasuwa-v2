export type Money = { amountMinor: string; currencyCode: string };

export const isMoney = (v: unknown): v is Money =>
  !!v && typeof v === 'object' && typeof (v as Money).amountMinor === 'string' && typeof (v as Money).currencyCode === 'string';

/** amount x percent, rounded half up, in bigint so large naira amounts never lose precision. Percent may have two decimals. */
export function weigh(amount: Money, percent: number): Money {
  const bp = BigInt(Math.round(percent * 100));
  const raw = BigInt(amount.amountMinor) * bp;
  const neg = raw < 0n;
  const abs = neg ? -raw : raw;
  const q = (abs + 5000n) / 10000n;
  return { amountMinor: (neg ? -q : q).toString(), currencyCode: amount.currencyCode };
}

/** Adds an amount into a per-currency totals map. */
export function addTo(totals: Record<string, string>, m: Money | null | undefined): void {
  if (!m || !isMoney(m)) return;
  totals[m.currencyCode] = (BigInt(totals[m.currencyCode] ?? '0') + BigInt(m.amountMinor)).toString();
}

export function mergeTotals(into: Record<string, string>, from: Record<string, string>): void {
  for (const [c, v] of Object.entries(from)) into[c] = (BigInt(into[c] ?? '0') + BigInt(v)).toString();
}
