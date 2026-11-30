import { Injectable, OnModuleInit, UnprocessableEntityException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { row } from '../../core/db/db.service';
import { RecordWriteHookRegistry, type RecordWriteHookInput } from '../../core/records/write-hooks';
import { validateSchedule, type DiscountSchedule } from './discount-schedule';

const bad = (field: string, message: string) => new UnprocessableEntityException({ message, errors: [{ field, message }] });

/** Integrity rules for catalogue records that the column types cannot express. */
@Injectable()
export class CatalogHooksService implements OnModuleInit {
  constructor(private readonly hooks: RecordWriteHookRegistry) {}

  onModuleInit(): void {
    this.hooks.register({
      id: 'commerce-catalog', objects: ['discountSchedule', 'priceBookEntry', 'priceBook', 'product', 'taxRule', 'productRule'], ops: ['create', 'update'], order: 60, run: (i) => this.run(i),
    });
  }

  private async run(i: RecordWriteHookInput): Promise<void> {
    const m: Record<string, unknown> = { ...(i.before ?? {}), ...i.patch };
    switch (i.object) {
      case 'discountSchedule': {
        const errors = validateSchedule({ mode: m.mode as DiscountSchedule['mode'], tiers: (m.tiers as DiscountSchedule['tiers'] | null) ?? [] });
        if (errors.length) throw new UnprocessableEntityException({ message: 'Invalid discount schedule', errors: errors.map((message) => ({ field: 'tiers', message })) });
        return;
      }
      case 'priceBook': {
        if (m.validFrom && m.validTo && String(m.validTo) < String(m.validFrom)) throw bad('validTo', 'Valid-to must not be before valid-from');
        return;
      }
      case 'priceBookEntry': {
        const book = await row<{ currency: string }>(i.tx, sql`select currency from price_book where id = ${String(m.priceBookId)}`);
        const cur = (m.unitPrice as { currencyCode?: string } | null)?.currencyCode;
        if (book && cur && cur !== book.currency) throw bad('unitPrice', `The price must be in the price book currency (${book.currency})`);
        if (m.unitPrice && BigInt((m.unitPrice as { amountMinor: string }).amountMinor) < 0n) throw bad('unitPrice', 'The price cannot be negative');
        return;
      }
      case 'taxRule': {
        const bps = Number(m.rateBps);
        if (!Number.isInteger(bps) || bps < 0 || bps > 10_000) throw bad('rateBps', 'The rate must be between 0 and 10000 basis points');
        return;
      }
      case 'productRule': {
        if (m.productId && m.productId === m.targetProductId) throw bad('targetProductId', 'A rule cannot target its own product');
        return;
      }
      case 'product': {
        if (m.parentProductId) {
          if (m.parentProductId === i.id) throw bad('parentProductId', 'A product cannot be its own variant parent');
          const parent = await row<{ parent_product_id: string | null }>(i.tx, sql`select parent_product_id from product where id = ${String(m.parentProductId)}`);
          if (parent?.parent_product_id) throw bad('parentProductId', 'Variants cannot have variants');
        }
        if (m.kind === 'BUNDLE') {
          const comps = m.bundleComponents as { productId?: string; quantity?: number }[] | null;
          if (!m.bundleType) throw bad('bundleType', 'Bundles need a type (FIXED or CONFIGURABLE)');
          if (!Array.isArray(comps) || !comps.length || comps.some((c) => !c.productId || !(Number(c.quantity) > 0))) throw bad('bundleComponents', 'Bundles need components with a product and a positive quantity');
          if (comps.some((c) => c.productId === i.id)) throw bad('bundleComponents', 'A bundle cannot contain itself');
        }
        return;
      }
    }
  }
}
