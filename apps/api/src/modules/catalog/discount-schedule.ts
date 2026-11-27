import { mulQty, pctOf, QTY_SCALE } from './money';

export type DiscountTier = { from: number; to?: number | null; discountPct: number };
export type DiscountMode = 'VOLUME' | 'SLAB' | 'RANGE';
export type DiscountSchedule = { mode: DiscountMode; tiers: DiscountTier[] };

export const normaliseTiers = (tiers: DiscountTier[]): DiscountTier[] => [...tiers].sort((a, b) => a.from - b.from);

/** Returns error messages for overlapping or malformed tiers, so bad schedules are rejected when saved, not when quoting. */
export function validateSchedule(s: DiscountSchedule): string[] {
  const errs: string[] = [];
  const t = normaliseTiers(s.tiers);
  if (!t.length) errs.push('At least one tier is required');
  t.forEach((x, i) => {
    if (!(x.from >= 0)) errs.push(`Tier ${i + 1}: "from" must be >= 0`);
    if (x.to != null && x.to <= x.from) errs.push(`Tier ${i + 1}: "to" must be greater than "from"`);
    if (!(x.discountPct >= 0 && x.discountPct <= 100)) errs.push(`Tier ${i + 1}: discount must be 0-100`);
    const prev = t[i - 1];
    if (prev && (prev.to == null || prev.to > x.from)) errs.push(`Tier ${i + 1} overlaps the previous tier`);
  });
  return errs;
}

/**
 * Discount in minor units for buying `qty` (4dp fixed point) at `unitMinor`.
 * VOLUME / RANGE: the tier containing the whole quantity sets one percentage for every unit (RANGE bounds are inclusive).
 * SLAB: each tier discounts only the units that fall inside it.
 */
export function scheduleDiscount(s: DiscountSchedule, qty: bigint, unitMinor: bigint): bigint {
  const tiers = normaliseTiers(s.tiers);
  if (s.mode === 'SLAB') {
    let total = 0n;
    for (const t of tiers) {
      const lo = BigInt(Math.round(t.from * Number(QTY_SCALE)));
      const hi = t.to == null ? qty : BigInt(Math.round(t.to * Number(QTY_SCALE)));
      const slice = (qty < hi ? qty : hi) - lo;
      if (slice <= 0n) continue;
      total += pctOf(mulQty(unitMinor, slice), Math.round(t.discountPct * 100));
    }
    return total;
  }
  const q = Number(qty) / Number(QTY_SCALE);
  const hit = [...tiers].reverse().find((t) => q >= t.from && (t.to == null || q <= t.to));
  return hit ? pctOf(mulQty(unitMinor, qty), Math.round(hit.discountPct * 100)) : 0n;
}
