import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { row, rows, type Tx } from '../../core/db/db.service';
import { notFound, unprocessable } from '../../core/http/problem';
import { FxService } from '../formula/fx';
import { expandBundle, type BundleComponent } from './bundles';
import { CommerceSettingsService } from './commerce-settings.service';
import { scheduleDiscount, type DiscountSchedule } from './discount-schedule';
import { divRound, formatQty, mulQty, parseQty, pctToBps } from './money';
import { calcLine, sumLines, type DocTotals, type LineCalc, type TaxRule } from './tax';

export type ProductPrice = {
  productId: string;
  currency: string;
  unitPriceMinor: string;
  /** Where the price came from: a price book entry, the parent product's entry, or the product's list price. */
  source: 'PRICE_BOOK' | 'PARENT_PRICE_BOOK' | 'LIST_PRICE';
  priceBookId: string | null;
  scheduleDiscountMinor: string;
  taxCategory: string;
};

/** Converts minor units at a decimal rate using 8-digit fixed point, so no float touches money. */
export const convertMinor = (minor: bigint, rate: number): bigint => divRound(minor * BigInt(Math.round(rate * 1e8)), 100_000_000n);

export type PricedLineInput = {
  productId?: string | null;
  description?: string;
  quantity: string | number;
  /** Manual price; when absent the price book decides. */
  unitPriceMinor?: string | null;
  discountPct?: string | number | null;
  taxCategory?: string;
  /** Index (in the input array) of the bundle parent of this line. */
  parentIndex?: number | null;
  isBundleParent?: boolean;
  /** Bundle components included in the parent's price. */
  free?: boolean;
  /** Optional components the rep picked on a configurable bundle. */
  selectedOptions?: string[];
};

export type PricedLine = {
  productId: string | null;
  description: string;
  quantity: string;
  unitPriceMinor: bigint;
  listPriceMinor: bigint;
  discountPct: string;
  parentIndex: number | null;
  isBundleParent: boolean;
  taxCategory: string;
  calc: LineCalc;
  /** Effective discount versus list price, 0-100, used by the approval gate. */
  effectiveDiscountPct: number;
};

export type PricedDocument = { currency: string; lines: PricedLine[]; totals: DocTotals; maxDiscountPct: number; taxRules: TaxRule[] };

export type PriceDocumentInput = {
  currency: string;
  priceBookId?: string | null;
  taxInclusive: boolean;
  applyWht: boolean;
  lines: PricedLineInput[];
  on?: Date;
  /** Locked rate from the price book currency to the document currency (quote FX lock). */
  fxRate?: number;
};

type ProductRow = { id: string; name: string; tax_category: string; list_price: { amountMinor?: string; currencyCode?: string } | null; parent_product_id: string | null; kind: string; bundle_type: string | null; bundle_components: BundleComponent[] | null };

@Injectable()
export class PricingService {
  constructor(
    private readonly settings: CommerceSettingsService,
    private readonly fx: FxService,
  ) {}

  private async product(tx: Tx, id: string): Promise<ProductRow> {
    const p = await row<ProductRow>(tx, sql`select id, name, tax_category, list_price, parent_product_id, kind, bundle_type, bundle_components from product where id = ${id} and deleted_at is null`);
    if (!p) throw notFound(`Product ${id} not found`);
    return p;
  }

  private async defaultBook(tx: Tx, currency: string, on: string): Promise<string | null> {
    const b = await row<{ id: string }>(tx, sql`select id from price_book where is_standard and is_active and deleted_at is null and currency = ${currency}
      and (valid_from is null or valid_from <= ${on}::date) and (valid_to is null or valid_to >= ${on}::date) order by created_at limit 1`);
    return b?.id ?? null;
  }

  private async entry(tx: Tx, bookId: string, productId: string, on: string): Promise<{ minor: bigint; currency: string } | null> {
    const e = await row<{ unit_price: { amountMinor: string; currencyCode: string } | null; currency: string }>(tx, sql`select e.unit_price, b.currency from price_book_entry e join price_book b on b.id = e.price_book_id
      where e.price_book_id = ${bookId} and e.product_id = ${productId} and e.is_active and e.deleted_at is null and b.is_active and b.deleted_at is null
        and (b.valid_from is null or b.valid_from <= ${on}::date) and (b.valid_to is null or b.valid_to >= ${on}::date)`);
    if (!e?.unit_price) return null;
    return { minor: BigInt(e.unit_price.amountMinor), currency: e.unit_price.currencyCode ?? e.currency };
  }

  private async schedule(tx: Tx, productId: string): Promise<DiscountSchedule | null> {
    const s = await row<{ mode: string; tiers: DiscountSchedule['tiers'] | null }>(tx, sql`select mode, tiers from discount_schedule where product_id = ${productId} and is_active and deleted_at is null order by created_at desc limit 1`);
    return s?.tiers ? { mode: s.mode as DiscountSchedule['mode'], tiers: s.tiers } : null;
  }

  /** Unit price (in `currency`) for a product, plus the schedule discount for the quantity. */
  async priceProduct(tx: Tx, input: { productId: string; priceBookId?: string | null; currency?: string; quantity?: string | number; on?: Date; fxRate?: number }): Promise<ProductPrice> {
    const settings = await this.settings.get(tx);
    const currency = input.currency ?? settings.defaultCurrency;
    const on = (input.on ?? new Date()).toISOString().slice(0, 10);
    const p = await this.product(tx, input.productId);
    const bookId = input.priceBookId ?? (await this.defaultBook(tx, currency, on));

    let found: { minor: bigint; currency: string } | null = null;
    let source: ProductPrice['source'] = 'PRICE_BOOK';
    if (bookId) {
      found = await this.entry(tx, bookId, p.id, on);
      if (!found && p.parent_product_id) {
        found = await this.entry(tx, bookId, p.parent_product_id, on);
        source = 'PARENT_PRICE_BOOK';
      }
    }
    if (!found && p.list_price?.amountMinor) {
      found = { minor: BigInt(p.list_price.amountMinor), currency: p.list_price.currencyCode ?? settings.defaultCurrency };
      source = 'LIST_PRICE';
    }
    if (!found) throw unprocessable(`No price for product "${p.name}"`, [{ field: 'productId', message: 'No price book entry or list price' }]);

    let unit = found.minor;
    if (found.currency !== currency) {
      const rate = input.fxRate ?? (await this.fx.convert(tx, 1, found.currency, currency, on));
      if (rate === null || rate === undefined) throw unprocessable(`No exchange rate from ${found.currency} to ${currency}`);
      unit = convertMinor(unit, rate);
    }
    const sched = await this.schedule(tx, p.id);
    const disc = sched ? scheduleDiscount(sched, parseQty(input.quantity ?? 1), unit) : 0n;
    return { productId: p.id, currency, unitPriceMinor: unit.toString(), source, priceBookId: bookId, scheduleDiscountMinor: disc.toString(), taxCategory: p.tax_category };
  }

  /** Expands bundle products into child lines (see bundles.ts) before pricing. */
  async expand(tx: Tx, lines: PricedLineInput[]): Promise<PricedLineInput[]> {
    const out: PricedLineInput[] = [];
    for (const l of lines) {
      const idx = out.length;
      out.push(l);
      if (!l.productId || l.parentIndex != null) continue;
      const p = await this.product(tx, l.productId);
      if (p.kind !== 'BUNDLE' || !p.bundle_components?.length) continue;
      out[idx] = { ...l, isBundleParent: true };
      const kids = expandBundle({ productId: p.id, bundleType: (p.bundle_type as 'FIXED' | 'CONFIGURABLE') ?? 'FIXED', components: p.bundle_components }, Number(l.quantity), l.selectedOptions);
      for (const k of kids) {
        const child = await this.product(tx, k.productId);
        out.push({ productId: k.productId, description: child.name, quantity: formatQty(parseQty(k.quantity)), parentIndex: idx, free: !k.priced, taxCategory: child.tax_category });
      }
    }
    return out;
  }

  async priceDocument(tx: Tx, input: PriceDocumentInput): Promise<PricedDocument> {
    const rules = await this.settings.taxRules(tx);
    const lines: PricedLine[] = [];
    let maxDisc = 0;
    for (const l of input.lines) {
      const qty = parseQty(l.quantity);
      let unit: bigint;
      let list: bigint;
      let sched = 0n;
      let category = l.taxCategory ?? 'STANDARD';
      let description = l.description ?? '';
      if (l.productId) {
        const price = l.free && l.unitPriceMinor == null
          ? null
          : await this.priceProduct(tx, { productId: l.productId, priceBookId: input.priceBookId, currency: input.currency, quantity: l.quantity, on: input.on, fxRate: input.fxRate });
        const p = await this.product(tx, l.productId);
        category = l.taxCategory ?? p.tax_category;
        description ||= p.name;
        list = price ? BigInt(price.unitPriceMinor) : 0n;
        unit = l.unitPriceMinor != null ? BigInt(l.unitPriceMinor) : list;
        if (price && l.unitPriceMinor == null) sched = BigInt(price.scheduleDiscountMinor);
      } else {
        if (l.unitPriceMinor == null) throw unprocessable('A line without a product needs a unit price', [{ field: 'unitPriceMinor', message: 'Required' }]);
        unit = BigInt(l.unitPriceMinor);
        list = unit;
      }
      if (unit < 0n) throw unprocessable('Unit price cannot be negative');
      const bps = pctToBps(l.discountPct ?? 0);
      const calc = calcLine({ quantity: qty, unitMinor: unit, scheduleDiscountMinor: sched, manualDiscountBps: bps, taxCategory: category }, rules, { taxInclusive: input.taxInclusive, applyWht: input.applyWht });
      // Price overrides count as discount for the approval gate: a rep cannot dodge it by typing a lower price.
      const listGross = mulQty(list, qty);
      const eff = listGross > 0n ? Number(((listGross - (calc.gross - calc.discount)) * 10_000n) / listGross) / 100 : 0;
      const effectiveDiscountPct = Math.max(0, Math.min(100, eff));
      maxDisc = Math.max(maxDisc, effectiveDiscountPct);
      lines.push({
        productId: l.productId ?? null, description, quantity: formatQty(qty), unitPriceMinor: unit, listPriceMinor: list, discountPct: String(bps / 100),
        parentIndex: l.parentIndex ?? null, isBundleParent: !!l.isBundleParent, taxCategory: category, calc, effectiveDiscountPct,
      });
    }
    return { currency: input.currency, lines, totals: sumLines(lines.map((x) => x.calc)), maxDiscountPct: maxDisc, taxRules: rules };
  }

  async listPriceBookEntries(tx: Tx, priceBookId: string) {
    return rows(tx, sql`select e.id, e.product_id as "productId", p.name, p.sku, e.unit_price as "unitPrice" from price_book_entry e join product p on p.id = e.product_id
      where e.price_book_id = ${priceBookId} and e.deleted_at is null order by p.name`);
  }
}
