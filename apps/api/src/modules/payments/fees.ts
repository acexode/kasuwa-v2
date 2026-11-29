/** Fee terms an admin configures per provider: percent in basis points (150 = 1.5%), a flat fee and an optional cap, all in minor units. */
export type FeeTerms = { percentBps: number; flatMinor: bigint; capMinor: bigint | null };
export type FeeSource = 'PROVIDER' | 'CALCULATED';

export const NO_FEE_TERMS: FeeTerms = { percentBps: 0, flatMinor: 0n, capMinor: null };

export const hasFeeTerms = (t: FeeTerms): boolean => t.percentBps > 0 || t.flatMinor > 0n;

/** Percent of the amount (rounded half up) plus the flat fee, never above the cap and never above the amount itself. */
export function calculateFee(terms: FeeTerms, amountMinor: bigint): bigint {
  if (amountMinor <= 0n) return 0n;
  const percent = (amountMinor * BigInt(terms.percentBps) + 5_000n) / 10_000n;
  let fee = percent + terms.flatMinor;
  if (terms.capMinor !== null && fee > terms.capMinor) fee = terms.capMinor;
  return fee > amountMinor ? amountMinor : fee;
}

/** What the provider reported wins; otherwise calculate from the terms; with neither the fee is unknown (null). */
export function resolveFee(reported: bigint | null, terms: FeeTerms, amountMinor: bigint): { feeMinor: bigint | null; source: FeeSource | null } {
  if (reported !== null && reported >= 0n) return { feeMinor: reported, source: 'PROVIDER' };
  if (hasFeeTerms(terms)) return { feeMinor: calculateFee(terms, amountMinor), source: 'CALCULATED' };
  return { feeMinor: null, source: null };
}

/** "12.5" or "1,5" style decimal text to minor units (2 decimals); null when it is not a plain non-negative number. */
export function decimalToMinor(v: unknown): bigint | null {
  const s = typeof v === 'number' ? String(v) : typeof v === 'string' ? v.trim() : '';
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const [w, f = ''] = s.split('.');
  const frac = f.padEnd(3, '0');
  const cents = BigInt(frac.slice(0, 2));
  return BigInt(w!) * 100n + cents + (frac[2]! >= '5' ? 1n : 0n);
}
