/**
 * Integer money maths. Amounts are bigint minor units (kobo/cents), quantities are fixed-point with 4 decimals,
 * rates are basis points (750 = 7.5%). Rounding is half away from zero, applied once per operation.
 */
export const QTY_SCALE = 10_000n;

const abs = (n: bigint): bigint => (n < 0n ? -n : n);

/** Divide with half-away-from-zero rounding. */
export function divRound(num: bigint, den: bigint): bigint {
  if (den === 0n) throw new Error('Division by zero');
  const neg = (num < 0n) !== (den < 0n);
  const q = (abs(num) * 2n + abs(den)) / (abs(den) * 2n);
  return neg ? -q : q;
}

/** "2.5" | 2.5 | "3" -> 25000n. Rejects more than 4 decimals, negatives and garbage. */
export function parseQty(q: string | number | bigint): bigint {
  if (typeof q === 'bigint') return q * QTY_SCALE;
  const s = String(q).trim();
  const m = /^(\d+)(?:\.(\d{1,4}))?$/.exec(s);
  if (!m) throw new Error(`Invalid quantity "${s}"`);
  return BigInt(m[1]!) * QTY_SCALE + BigInt((m[2] ?? '').padEnd(4, '0') || '0');
}

export function formatQty(q: bigint): string {
  const whole = q / QTY_SCALE;
  const frac = (q % QTY_SCALE).toString().padStart(4, '0').replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : `${whole}`;
}

export const mulQty = (unitMinor: bigint, qty: bigint): bigint => divRound(unitMinor * qty, QTY_SCALE);

export const pctOf = (amount: bigint, bps: number): bigint => divRound(amount * BigInt(bps), 10_000n);

/** 12.5 (percent) -> 1250 bps. */
export function pctToBps(pct: string | number | null | undefined): number {
  const n = Number(pct ?? 0);
  if (!Number.isFinite(n) || n < 0 || n > 100) throw new Error(`Discount must be between 0 and 100 (got ${pct})`);
  return Math.round(n * 100);
}

export type Money = { amountMinor: string; currencyCode: string };
export const money = (minor: bigint, currencyCode: string): Money => ({ amountMinor: minor.toString(), currencyCode });
export const minorOf = (m: { amountMinor?: string | number | bigint } | null | undefined): bigint =>
  m?.amountMinor === undefined || m.amountMinor === null ? 0n : BigInt(m.amountMinor);
