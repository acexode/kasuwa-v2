/** Numeric value of a cell for column totals. Money is `{amountMinor}` (minor units), numbers may arrive as strings. */
export function numericValueOf(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'object' && 'amountMinor' in (v as object)) return numericValueOf((v as { amountMinor: unknown }).amountMinor);
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}
