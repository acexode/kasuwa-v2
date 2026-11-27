import { describe, expect, it } from 'vitest';
import { checkConfiguration, expandBundle } from './bundles';
import { scheduleDiscount, validateSchedule, type DiscountSchedule } from './discount-schedule';
import { divRound, formatQty, parseQty, pctOf, pctToBps } from './money';
import { calcLine, defaultRules, sumLines, type TaxRule } from './tax';

const calc = (qty: string, unit: bigint, o: { disc?: number; sched?: bigint; cat?: string; incl?: boolean; wht?: boolean; rules?: TaxRule[] } = {}) =>
  calcLine({ quantity: parseQty(qty), unitMinor: unit, manualDiscountBps: o.disc, scheduleDiscountMinor: o.sched, taxCategory: o.cat ?? 'STANDARD' }, o.rules ?? defaultRules(), {
    taxInclusive: o.incl ?? false, applyWht: o.wht ?? false,
  });

describe('money', () => {
  it('rounds half away from zero', () => {
    expect(divRound(5n, 2n)).toBe(3n);
    expect(divRound(-5n, 2n)).toBe(-3n);
    expect(divRound(4n, 3n)).toBe(1n);
    expect(divRound(-4n, 3n)).toBe(-1n);
  });
  it('parses quantities with up to 4 decimals', () => {
    expect(parseQty('2.5')).toBe(25000n);
    expect(parseQty(3)).toBe(30000n);
    expect(formatQty(25000n)).toBe('2.5');
    expect(formatQty(30000n)).toBe('3');
    expect(() => parseQty('1.12345')).toThrow();
    expect(() => parseQty('-1')).toThrow();
    expect(() => parseQty('abc')).toThrow();
  });
  it('converts percentages to basis points', () => {
    expect(pctToBps(12.5)).toBe(1250);
    expect(pctToBps('7.5')).toBe(750);
    expect(() => pctToBps(101)).toThrow();
    expect(pctOf(100_000n, 750)).toBe(7_500n);
  });
});

describe('tax-exclusive pricing', () => {
  it('adds 7.5% VAT on the discounted amount', () => {
    const l = calc('2', 100_000n, { disc: 1000 }); // 2 x 1000.00 less 10%
    expect(l.gross).toBe(200_000n);
    expect(l.discount).toBe(20_000n);
    expect(l.net).toBe(180_000n);
    expect(l.tax).toBe(13_500n);
    expect(l.total).toBe(193_500n);
  });
  it('charges no VAT on zero-rated and exempt categories', () => {
    expect(calc('1', 50_000n, { cat: 'ZERO_RATED' }).tax).toBe(0n);
    expect(calc('1', 50_000n, { cat: 'EXEMPT' }).total).toBe(50_000n);
  });
  it('supports several taxes on one line', () => {
    const rules: TaxRule[] = [...defaultRules(), { code: 'EDU', kind: 'OTHER', category: 'STANDARD', rateBps: 200 }];
    const l = calc('1', 100_000n, { rules });
    expect(l.taxes.map((t) => [t.code, t.amountMinor])).toEqual([['VAT', '7500'], ['EDU', '2000']]);
    expect(l.total).toBe(109_500n);
  });
  it('applies schedule discount before the manual percentage', () => {
    const l = calc('10', 10_000n, { sched: 10_000n, disc: 1000 }); // gross 100000, -10000 -> 90000, -10% -> 81000
    expect(l.discount).toBe(19_000n);
    expect(l.net).toBe(81_000n);
  });
  it('rejects discounts beyond the line amount', () => {
    expect(() => calc('1', 1_000n, { sched: 2_000n })).toThrow();
  });
  it('withholding tax reduces the amount due but not the total', () => {
    const rules: TaxRule[] = [...defaultRules(), { code: 'WHT', kind: 'WHT', category: 'STANDARD', rateBps: 500 }];
    const l = calc('1', 200_000n, { rules, wht: true });
    expect(l.total).toBe(215_000n);
    expect(l.wht).toBe(10_000n);
    const t = sumLines([l]);
    expect(t.amountDue).toBe(205_000n);
    expect(calc('1', 200_000n, { rules, wht: false }).wht).toBe(0n);
  });
});

describe('tax-inclusive pricing', () => {
  it('backs the net out of the entered price', () => {
    const l = calc('1', 107_500n, { incl: true });
    expect(l.net).toBe(100_000n);
    expect(l.tax).toBe(7_500n);
    expect(l.total).toBe(107_500n);
  });
  it('keeps net + tax equal to the entered price with several taxes', () => {
    const rules: TaxRule[] = [...defaultRules(), { code: 'EDU', kind: 'OTHER', category: 'STANDARD', rateBps: 200 }];
    const l = calc('3', 33_333n, { incl: true, rules });
    expect(l.net + l.tax).toBe(99_999n);
    expect(l.taxes.reduce((s, t) => s + BigInt(t.amountMinor), 0n)).toBe(l.tax);
  });
  it('leaves exempt lines untouched', () => {
    expect(calc('1', 5_000n, { incl: true, cat: 'EXEMPT' }).total).toBe(5_000n);
  });
});

describe('document totals', () => {
  it('sums lines and the tax breakdown without float drift', () => {
    const lines = [calc('1', 33_333n), calc('1', 33_333n), calc('1', 33_333n)];
    const t = sumLines(lines);
    expect(t.subtotal).toBe(99_999n);
    expect(t.taxTotal).toBe(lines.reduce((s, l) => s + l.tax, 0n));
    expect(t.total).toBe(t.subtotal + t.taxTotal);
    expect(t.taxBreakdown).toHaveLength(1);
  });
});

describe('discount schedules', () => {
  const tiers = [
    { from: 1, to: 9, discountPct: 0 },
    { from: 10, to: 49, discountPct: 5 },
    { from: 50, to: null, discountPct: 10 },
  ];
  it('volume: the whole quantity gets the matching tier', () => {
    const s: DiscountSchedule = { mode: 'VOLUME', tiers };
    expect(scheduleDiscount(s, parseQty(5), 1_000n)).toBe(0n);
    expect(scheduleDiscount(s, parseQty(20), 1_000n)).toBe(1_000n); // 5% of 20_000
    expect(scheduleDiscount(s, parseQty(100), 1_000n)).toBe(10_000n);
  });
  it('slab: each tier discounts only its own units', () => {
    const s: DiscountSchedule = { mode: 'SLAB', tiers: [{ from: 0, to: 10, discountPct: 0 }, { from: 10, to: 50, discountPct: 10 }, { from: 50, discountPct: 20 }] };
    expect(scheduleDiscount(s, parseQty(10), 1_000n)).toBe(0n);
    expect(scheduleDiscount(s, parseQty(30), 1_000n)).toBe(2_000n); // 20 units x 10%
    expect(scheduleDiscount(s, parseQty(60), 1_000n)).toBe(4_000n + 2_000n); // 40x10% + 10x20%
  });
  it('range: explicit inclusive bounds', () => {
    const s: DiscountSchedule = { mode: 'RANGE', tiers: [{ from: 10, to: 20, discountPct: 8 }] };
    expect(scheduleDiscount(s, parseQty(20), 100n)).toBe(160n);
    expect(scheduleDiscount(s, parseQty(21), 100n)).toBe(0n);
    expect(scheduleDiscount(s, parseQty(9), 100n)).toBe(0n);
  });
  it('validates tier overlap and bounds', () => {
    expect(validateSchedule({ mode: 'VOLUME', tiers })).toEqual([]);
    expect(validateSchedule({ mode: 'VOLUME', tiers: [{ from: 1, to: 10, discountPct: 1 }, { from: 5, to: 20, discountPct: 2 }] })).not.toEqual([]);
    expect(validateSchedule({ mode: 'VOLUME', tiers: [{ from: 1, discountPct: 1 }, { from: 5, discountPct: 2 }] })).not.toEqual([]);
    expect(validateSchedule({ mode: 'VOLUME', tiers: [{ from: 5, to: 2, discountPct: 120 }] }).length).toBe(2);
    expect(validateSchedule({ mode: 'VOLUME', tiers: [] })).toEqual(['At least one tier is required']);
  });
});

describe('bundles and configuration rules', () => {
  const comps = [{ productId: 'a', quantity: 1 }, { productId: 'b', quantity: 2, optional: true }, { productId: 'c', quantity: 1, optional: true }];
  it('fixed bundles include every component, unpriced', () => {
    const out = expandBundle({ productId: 'p', bundleType: 'FIXED', components: comps }, 3);
    expect(out).toEqual([{ productId: 'a', quantity: 3, priced: false }, { productId: 'b', quantity: 6, priced: false }, { productId: 'c', quantity: 3, priced: false }]);
  });
  it('configurable bundles include mandatory parts and the chosen options (priced)', () => {
    const out = expandBundle({ productId: 'p', bundleType: 'CONFIGURABLE', components: comps }, 1, ['b']);
    expect(out).toEqual([{ productId: 'a', quantity: 1, priced: false }, { productId: 'b', quantity: 2, priced: true }]);
  });
  it('requires and excludes rules only fire for products present', () => {
    const rules = [
      { ruleType: 'REQUIRES' as const, productId: 'x', targetProductId: 'y' },
      { ruleType: 'EXCLUDES' as const, productId: 'x', targetProductId: 'z', message: 'no z' },
    ];
    expect(checkConfiguration(['q'], rules)).toEqual([]);
    expect(checkConfiguration(['x', 'y'], rules)).toEqual([]);
    expect(checkConfiguration(['x'], rules).map((v) => v.rule)).toEqual(['REQUIRES']);
    expect(checkConfiguration(['x', 'y', 'z'], rules)).toEqual([expect.objectContaining({ rule: 'EXCLUDES', message: 'no z' })]);
  });
});
