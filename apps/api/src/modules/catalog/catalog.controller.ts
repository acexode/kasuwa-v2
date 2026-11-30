import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { PermissionFlag } from '@kasuwa/shared';
import { Ctx, TenantRoute } from '../../core/auth/guards';
import { sql } from 'drizzle-orm';
import { DbService, row, rows } from '../../core/db/db.service';
import { parse } from '../../core/http/problem';
import { PermissionService } from '../../core/permissions/permission.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { CommerceSettingsService } from './commerce-settings.service';
import { validateSchedule } from './discount-schedule';
import { OpportunityLinesService } from './opportunity-lines.service';
import { PricingService } from './pricing.service';
import { RecordsService } from '../../core/records/records.service';

const Currency = z.string().regex(/^[A-Z]{3}$/);
const SettingsBody = z.object({
  defaultCurrency: Currency, taxInclusive: z.boolean(), paymentTermsDays: z.number().int().min(0).max(365), quoteValidityDays: z.number().int().min(1).max(730),
  numberPadding: z.number().int().min(1).max(12), discountThresholdPct: z.number().min(0).max(100).nullable(), discountApprovalProcessId: z.string().uuid().nullable(),
  defaultPaymentProvider: z.enum(['log', 'paystack', 'flutterwave']), einvoiceProvider: z.enum(['log', 'nrs-mbs']), sellerTin: z.string().max(40).nullable(),
  prefixes: z.object({ quote: z.string().max(12), order: z.string().max(12), po: z.string().max(12), invoice: z.string().max(12), creditNote: z.string().max(12) }).partial(),
  invoiceReminders: z.object({
    enabled: z.boolean(), sendHour: z.number().int().min(0).max(23),
    steps: z.array(z.object({ id: z.string().min(1).max(40), offsetDays: z.number().int().min(-60).max(180), channel: z.enum(['whatsapp', 'email']) })).max(12),
  }),
  autoSendInvoices: z.object({ enabled: z.boolean(), channels: z.array(z.enum(['whatsapp', 'email'])).min(1).max(2) }),
}).partial();

const LineBody = z.object({
  productId: z.string().uuid().nullable().optional(), description: z.string().max(500).optional(), quantity: z.union([z.string(), z.number()]),
  unitPriceMinor: z.string().regex(/^\d+$/).nullable().optional(), discountPct: z.union([z.string(), z.number()]).nullable().optional(),
});

/** Catalogue lookups, tenant commerce settings and opportunity line items. Records themselves use the generic records API. */
@ApiTags('commerce')
@Controller()
@TenantRoute()
export class CatalogController {
  constructor(
    private readonly dbs: DbService,
    private readonly pricing: PricingService,
    private readonly settings: CommerceSettingsService,
    private readonly perms: PermissionService,
    private readonly oppLines: OpportunityLinesService,
    private readonly records: RecordsService,
  ) {}

  @Get('commerce/settings')
  async getSettings(@Ctx() ctx: RequestContext) {
    return { data: await this.dbs.withTenantTx(ctx, (tx) => this.settings.get(tx)) };
  }

  @Put('commerce/settings')
  async putSettings(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    this.perms.assertFlag(ctx, PermissionFlag.COMMERCE_ADMIN);
    const p = parse(SettingsBody, body);
    return { data: await this.dbs.withTenantTx(ctx, (tx) => this.settings.update(tx, ctx.tenantId, p)) };
  }

  @Get('commerce/tax-rules')
  async taxRules(@Ctx() ctx: RequestContext) {
    return { data: await this.dbs.withTenantTx(ctx, (tx) => this.settings.taxRules(tx)) };
  }

  /** Catalogue table figures: price books each product is listed in, and quotes that used it this calendar quarter. */
  @Get('catalog/product-stats')
  async productStats(@Ctx() ctx: RequestContext) {
    await this.perms.assertObject(ctx, 'product', 'read');
    return {
      data: await this.dbs.withTenantTx(ctx, async (tx) => {
        const books = await row<{ n: string }>(tx, sql`select count(*)::text as n from price_book where deleted_at is null and is_active`);
        const perProduct = await rows<{ productId: string; priceBooks: number; quotes: number }>(tx, sql`
          select p.id as "productId",
            (select count(distinct e.price_book_id)::int from price_book_entry e join price_book b on b.id = e.price_book_id where e.product_id = p.id and e.deleted_at is null and b.deleted_at is null and b.is_active) as "priceBooks",
            (select count(distinct l.quote_id)::int from quote_line l join quote q on q.id = l.quote_id where l.product_id = p.id and l.deleted_at is null and q.deleted_at is null and q.created_at >= date_trunc('quarter', now())) as quotes
          from product p where p.deleted_at is null`);
        const q = await row<{ q: number }>(tx, sql`select extract(quarter from now())::int as q`);
        return { priceBookCount: Number(books?.n ?? 0), quarter: q?.q ?? 1, products: perProduct };
      }),
    };
  }

  @Get('catalog/price')
  async price(@Ctx() ctx: RequestContext, @Query('productId', ParseUUIDPipe) productId: string, @Query('priceBookId') priceBookId?: string, @Query('currency') currency?: string, @Query('quantity') quantity?: string) {
    await this.perms.assertObject(ctx, 'product', 'read');
    return { data: await this.dbs.withTenantTx(ctx, (tx) => this.pricing.priceProduct(tx, { productId, priceBookId: priceBookId || undefined, currency: currency || undefined, quantity: quantity ?? 1 })) };
  }

  @Get('catalog/price-books/:id/entries')
  async entries(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    await this.perms.assertObject(ctx, 'priceBookEntry', 'read');
    const data = await this.dbs.withTenantTx(ctx, (tx) => this.pricing.listPriceBookEntries(tx, id));
    return { data, pageInfo: { endCursor: null, hasNextPage: false }, totalCount: data.length };
  }

  @Post('catalog/discount-schedules/validate')
  async validate(@Body() body: unknown) {
    const s = parse(z.object({ mode: z.enum(['VOLUME', 'SLAB', 'RANGE']), tiers: z.array(z.object({ from: z.number(), to: z.number().nullable().optional(), discountPct: z.number() })) }), body);
    const errors = validateSchedule(s);
    return { data: { valid: errors.length === 0, errors } };
  }

  @Post('catalog/products/:id/variants')
  async variant(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(z.object({ name: z.string().min(1).optional(), sku: z.string().min(1).optional(), attributes: z.record(z.string(), z.string()) }), body);
    const data = await this.dbs.withTenantTx(ctx, async (tx) => {
      const parent = await this.records.get(tx, ctx, 'product', id);
      const suffix = Object.values(b.attributes).join(' / ');
      return this.records.create(tx, ctx, 'product', {
        name: b.name ?? `${String(parent.name)} (${suffix})`, sku: b.sku, family: parent.family, unit: parent.unit, taxCategory: parent.taxCategory, kind: 'PRODUCT',
        parentProductId: id, variantAttributes: b.attributes, listPrice: parent.listPrice ?? null,
      });
    });
    return { data };
  }

  /* ---------- opportunity line items ---------- */

  @Get('opportunities/:id/line-items')
  async getLines(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    await this.perms.assertObject(ctx, 'opportunityProduct', 'read');
    return { data: await this.dbs.withTenantTx(ctx, (tx) => this.oppLines.list(tx, id)) };
  }

  @Put('opportunities/:id/line-items')
  async putLines(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(z.object({ lines: z.array(LineBody).max(200), amountOverride: z.boolean().optional() }), body);
    return { data: await this.oppLines.replace(ctx, id, b.lines, b.amountOverride) };
  }

  @Post('opportunities/:id/line-items/rollup')
  async rollup(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(z.object({ amountOverride: z.boolean().optional() }), body);
    return { data: await this.oppLines.rollupFor(ctx, id, b.amountOverride) };
  }
}
