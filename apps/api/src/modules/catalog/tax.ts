import { divRound, pctOf } from './money';

export type TaxKind = 'VAT' | 'WHT' | 'OTHER';
export type TaxRule = { code: string; kind: TaxKind; category: string; rateBps: number };
export type TaxLine = { code: string; kind: TaxKind; rateBps: number; amountMinor: string };

/** Nigerian VAT default (7.5%), used when a tenant has no tax rules of its own. */
export const DEFAULT_VAT_BPS = 750;
export const TAX_CATEGORIES = ['STANDARD', 'ZERO_RATED', 'EXEMPT'] as const;

export function defaultRules(vatBps = DEFAULT_VAT_BPS): TaxRule[] {
  return [{ code: 'VAT', kind: 'VAT', category: 'STANDARD', rateBps: vatBps }];
}

/** Rules for a category (exact match or '*'). Withholding is never added to the total, so it is selected separately. */
export const rulesFor = (rules: TaxRule[], category: string, wht: boolean): TaxRule[] =>
  rules.filter((r) => (r.category === category || r.category === '*') && (r.kind === 'WHT') === wht);

export type LineCalcInput = {
  quantity: bigint;
  unitMinor: bigint;
  /** Discount from a schedule in minor units, taken before the manual percentage. */
  scheduleDiscountMinor?: bigint;
  manualDiscountBps?: number;
  taxCategory: string;
};
export type LineCalc = {
  gross: bigint;
  discount: bigint;
  net: bigint;
  taxes: TaxLine[];
  /** Withholding entries: stored beside `taxes` (kind WHT) but never part of `tax` or `total`. */
  whtLines: TaxLine[];
  tax: bigint;
  wht: bigint;
  total: bigint;
};

/**
 * Prices one line. Tax-exclusive: tax is added on the discounted amount. Tax-inclusive: the entered price already contains
 * tax, so the net is backed out of it and tax is split across the rules by rate (the last rule absorbs the rounding remainder).
 */
export function calcLine(input: LineCalcInput, rules: TaxRule[], opts: { taxInclusive: boolean; applyWht: boolean }): LineCalc {
  const gross = divRound(input.unitMinor * input.quantity, 10_000n);
  const sched = input.scheduleDiscountMinor ?? 0n;
  const manual = pctOf(gross - sched, input.manualDiscountBps ?? 0);
  const discount = sched + manual;
  const discounted = gross - discount;
  if (discounted < 0n) throw new Error('Discount exceeds the line amount');

  const vatRules = rulesFor(rules, input.taxCategory, false);
  const rateSum = vatRules.reduce((s, r) => s + r.rateBps, 0);
  let net = discounted;
  let tax = 0n;
  const taxes: TaxLine[] = [];
  if (opts.taxInclusive && rateSum > 0) {
    net = divRound(discounted * 10_000n, 10_000n + BigInt(rateSum));
    tax = discounted - net;
    let allocated = 0n;
    vatRules.forEach((r, i) => {
      const amt = i === vatRules.length - 1 ? tax - allocated : divRound(tax * BigInt(r.rateBps), BigInt(rateSum));
      allocated += amt;
      taxes.push({ code: r.code, kind: r.kind, rateBps: r.rateBps, amountMinor: amt.toString() });
    });
  } else {
    for (const r of vatRules) {
      const amt = pctOf(net, r.rateBps);
      tax += amt;
      taxes.push({ code: r.code, kind: r.kind, rateBps: r.rateBps, amountMinor: amt.toString() });
    }
  }
  const whtLines: TaxLine[] = opts.applyWht
    ? rulesFor(rules, input.taxCategory, true).map((r) => ({ code: r.code, kind: r.kind, rateBps: r.rateBps, amountMinor: pctOf(net, r.rateBps).toString() }))
    : [];
  const wht = whtLines.reduce((s, l) => s + BigInt(l.amountMinor), 0n);
  return { gross, discount, net, taxes, whtLines, tax, wht, total: net + tax };
}

export type DocTotals = {
  /** Net of discounts, before tax. */
  subtotal: bigint;
  discountTotal: bigint;
  taxTotal: bigint;
  whtTotal: bigint;
  /** subtotal + tax. Withholding reduces what the customer pays, not the total. */
  total: bigint;
  amountDue: bigint;
  taxBreakdown: { code: string; amountMinor: string }[];
};

export function sumLines(lines: LineCalc[]): DocTotals {
  const by = new Map<string, bigint>();
  let subtotal = 0n, discountTotal = 0n, taxTotal = 0n, whtTotal = 0n;
  for (const l of lines) {
    subtotal += l.net;
    discountTotal += l.discount;
    taxTotal += l.tax;
    whtTotal += l.wht;
    for (const t of l.taxes) by.set(t.code, (by.get(t.code) ?? 0n) + BigInt(t.amountMinor));
  }
  const total = subtotal + taxTotal;
  return { subtotal, discountTotal, taxTotal, whtTotal, total, amountDue: total - whtTotal, taxBreakdown: [...by].map(([code, a]) => ({ code, amountMinor: a.toString() })) };
}
