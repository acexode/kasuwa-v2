import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, row, rows, type Tx } from '../../core/db/db.service';
import { OnKasuwaEvent } from '../../core/events/on-event.decorator';
import type { KasuwaEvent } from '../../core/events/events.types';
import { RecordsService } from '../../core/records/records.service';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { FxService } from '../formula/fx';
import { CommerceSettingsService } from './commerce-settings.service';
import { minorOf, money, mulQty, parseQty, pctToBps } from './money';
import { convertMinor, PricingService, type PricedLineInput } from './pricing.service';

@Injectable()
export class OpportunityLinesService {
  constructor(
    private readonly dbs: DbService,
    private readonly records: RecordsService,
    private readonly pricing: PricingService,
    private readonly settings: CommerceSettingsService,
    private readonly fx: FxService,
  ) {}

  async list(tx: Tx, opportunityId: string) {
    const lines = await rows(tx, sql`select id, product_id as "productId", description, quantity::text as quantity, unit_price as "unitPrice", discount_pct::text as "discountPct", line_total as "lineTotal"
      from opportunity_product where opportunity_id = ${opportunityId} and deleted_at is null order by position, created_at`);
    const o = await row<{ o: boolean }>(tx, sql`select amount_override as o from commerce_opportunity_setting where opportunity_id = ${opportunityId}`);
    return { lines, amountOverride: o?.o ?? false };
  }

  /** Replaces the line items. Prices come from the standard price book unless a unit price is given. */
  async replace(ctx: RequestContext, opportunityId: string, lines: PricedLineInput[], amountOverride?: boolean) {
    return this.dbs.withTenantTx(ctx, async (tx) => {
      await this.records.get(tx, ctx, 'opportunity', opportunityId);
      await tx.execute(sql`delete from opportunity_product where opportunity_id = ${opportunityId}`);
      for (const [i, l] of lines.entries()) {
        const body: Record<string, unknown> = { opportunityId, productId: l.productId ?? null, description: l.description ?? null, quantity: String(l.quantity), discountPct: String(l.discountPct ?? 0), position: i };
        // Without a manual price the write hook looks one up from the price book.
        if (l.unitPriceMinor != null) body.unitPrice = { amountMinor: l.unitPriceMinor, currencyCode: (await this.settings.get(tx)).defaultCurrency };
        await this.records.create(tx, ctx, 'opportunityProduct', body);
      }
      if (amountOverride !== undefined) await this.setOverride(tx, ctx.tenantId, opportunityId, amountOverride);
      await this.rollup(tx, ctx, opportunityId);
      return this.list(tx, opportunityId);
    });
  }

  private async setOverride(tx: Tx, tenantId: string, opportunityId: string, v: boolean): Promise<void> {
    await tx.execute(sql`insert into commerce_opportunity_setting (tenant_id, opportunity_id, amount_override) values (${tenantId}, ${opportunityId}, ${v})
      on conflict (tenant_id, opportunity_id) do update set amount_override = excluded.amount_override`);
  }

  async rollupFor(ctx: RequestContext, opportunityId: string, amountOverride?: boolean) {
    return this.dbs.withTenantTx(ctx, async (tx) => {
      if (amountOverride !== undefined) await this.setOverride(tx, ctx.tenantId, opportunityId, amountOverride);
      return this.rollup(tx, ctx, opportunityId);
    });
  }

  /**
   * Opportunity amount = sum of line totals, unless the rep chose to override it. Lines in other currencies are converted into
   * the opportunity's currency. Returns the amount now on the opportunity.
   */
  async rollup(tx: Tx, ctx: RequestContext, opportunityId: string): Promise<{ amount: unknown; overridden: boolean }> {
    const opp = await this.records.get(tx, ctx, 'opportunity', opportunityId);
    const ov = await row<{ o: boolean }>(tx, sql`select amount_override as o from commerce_opportunity_setting where opportunity_id = ${opportunityId}`);
    if (ov?.o) return { amount: opp.amount ?? null, overridden: true };
    const lines = await rows<{ line_total: { amountMinor?: string; currencyCode?: string } | null }>(tx, sql`select line_total from opportunity_product where opportunity_id = ${opportunityId} and deleted_at is null`);
    if (!lines.length) return { amount: opp.amount ?? null, overridden: false };
    const s = await this.settings.get(tx);
    const currency = (opp.amount as { currencyCode?: string } | null)?.currencyCode ?? lines[0]?.line_total?.currencyCode ?? s.defaultCurrency;
    let sum = 0n;
    for (const l of lines) {
      const m = minorOf(l.line_total);
      const from = l.line_total?.currencyCode ?? currency;
      if (from === currency) sum += m;
      else {
        const rate = await this.fx.convert(tx, 1, from, currency, new Date().toISOString().slice(0, 10));
        if (rate !== null) sum += convertMinor(m, rate);
      }
    }
    const amount = money(sum, currency);
    const cur = opp.amount as { amountMinor?: string; currencyCode?: string } | null;
    if (cur?.amountMinor !== amount.amountMinor || cur?.currencyCode !== amount.currencyCode) await this.records.update(tx, ctx, 'opportunity', opportunityId, { amount });
    return { amount, overridden: false };
  }

  /** Lines edited through the generic records API keep the opportunity amount in step. Idempotent. */
  @OnKasuwaEvent(['record.created', 'record.updated', 'record.deleted', 'record.destroyed'], { object: 'opportunityProduct' })
  async onLineChanged(event: KasuwaEvent): Promise<void> {
    const p = event.payload as { record?: { opportunityId?: string }; after?: { opportunityId?: string } };
    const oppId = p.record?.opportunityId ?? p.after?.opportunityId;
    if (!oppId) return;
    const ctx = systemContext(event.tenantId);
    await this.dbs.withTenantTx(ctx, async (tx) => {
      if (!(await row(tx, sql`select 1 from opportunity where id = ${oppId} and deleted_at is null`))) return;
      await this.rollup(tx, ctx, oppId);
    });
  }

  /** Exposed for unit tests of the line-total formula. */
  static lineTotal(unitMinor: bigint, qty: string, discountPct: number | string): bigint {
    const gross = mulQty(unitMinor, parseQty(qty));
    return gross - (gross * BigInt(pctToBps(discountPct))) / 10_000n;
  }
}
