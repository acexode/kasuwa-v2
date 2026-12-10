import { Body, Controller, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Req } from '@nestjs/common';
import { ApiExcludeController, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { z } from 'zod';
import { PermissionFlag } from '@kasuwa/shared';
import { Ctx, TenantRoute } from '../../core/auth/guards';
import { parse } from '../../core/http/problem';
import { PermissionService } from '../../core/permissions/permission.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { MatchingRulesService } from './matching-rules';
import { PaymentsService } from './payments.service';
import { ReconciliationService } from './reconciliation.service';
import { SettlementService } from './settlement.service';

const LinkBody = z.object({
  invoiceId: z.string().uuid().optional(), quoteId: z.string().uuid().optional(), amountMinor: z.string().regex(/^\d+$/).optional(),
  provider: z.enum(['log', 'paystack', 'flutterwave']).optional(), email: z.string().email().optional(), callbackUrl: z.string().url().optional(), expiresInHours: z.number().int().min(1).max(24 * 90).optional(),
});

@ApiTags('payments')
@Controller()
@TenantRoute()
export class PaymentsController {
  constructor(
    private readonly payments: PaymentsService,
    private readonly perms: PermissionService,
    private readonly recon: ReconciliationService,
    private readonly settlement: SettlementService,
    private readonly matching: MatchingRulesService,
  ) {}

  @Get('payments/providers')
  async providers(@Ctx() ctx: RequestContext) {
    this.perms.assertFlag(ctx, PermissionFlag.COMMERCE_ADMIN);
    const data = await this.payments.listConfigs(ctx);
    return { data, pageInfo: { endCursor: null, hasNextPage: false }, totalCount: data.length };
  }

  @Put('payments/providers/:provider')
  async saveProvider(@Ctx() ctx: RequestContext, @Param('provider') provider: string, @Body() body: unknown) {
    this.perms.assertFlag(ctx, PermissionFlag.COMMERCE_ADMIN);
    const b = parse(z.object({ secret: z.string().min(1).max(500), publicKey: z.string().max(500).optional(), isActive: z.boolean().optional() }), body);
    return { data: await this.payments.saveConfig(ctx, provider, b) };
  }

  @Put('payments/providers/:provider/fees')
  async saveFees(@Ctx() ctx: RequestContext, @Param('provider') provider: string, @Body() body: unknown) {
    this.perms.assertFlag(ctx, PermissionFlag.COMMERCE_ADMIN);
    const b = parse(z.object({ percentBps: z.number().int().min(0).max(10_000), flatMinor: z.string().regex(/^\d{1,15}$/).default('0'), capMinor: z.string().regex(/^\d{1,15}$/).nullable().default(null) }), body);
    return { data: await this.payments.saveFeeTerms(ctx, provider, b) };
  }

  @Get('payments/matching-rules')
  async getMatchingRules(@Ctx() ctx: RequestContext) {
    this.perms.assertFlag(ctx, PermissionFlag.COMMERCE_ADMIN);
    return { data: await this.matching.get(ctx) };
  }

  @Put('payments/matching-rules')
  async saveMatchingRules(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    this.perms.assertFlag(ctx, PermissionFlag.COMMERCE_ADMIN);
    return { data: await this.matching.put(ctx, body) };
  }

  @Get('payments/settlement')
  async getSettlement(@Ctx() ctx: RequestContext) {
    this.perms.assertFlag(ctx, PermissionFlag.COMMERCE_ADMIN);
    return { data: await this.settlement.get(ctx) };
  }

  /** Bank name and the last four digits only. A longer digit string is refused, so a full account number can never be stored by mistake. */
  @Put('payments/settlement')
  async saveSettlement(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    this.perms.assertFlag(ctx, PermissionFlag.COMMERCE_ADMIN);
    const b = parse(z.object({
      bankName: z.string().trim().min(1).max(80), accountLast4: z.string().regex(/^\d{4}$/, 'Enter only the last 4 digits'),
      payoutTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM'), payoutDays: z.enum(['DAILY', 'WEEKDAYS']).default('DAILY'),
      timeZone: z.string().max(64).refine((z_) => { try { new Intl.DateTimeFormat('en', { timeZone: z_ }); return true; } catch { return false; } }, 'Unknown time zone').optional(),
    }), body);
    return { data: await this.settlement.save(ctx, b) };
  }

  @Get('payments/reconciliation')
  async reconciliation(@Ctx() ctx: RequestContext) {
    await this.perms.assertObject(ctx, 'payment', 'read');
    return { data: await this.recon.overview(ctx) };
  }

  @Get('payments/reconciliation/rows')
  async reconciliationRows(@Ctx() ctx: RequestContext, @Query('tab') tab = 'today') {
    await this.perms.assertObject(ctx, 'payment', 'read');
    return { data: await this.recon.list(ctx, parse(z.enum(['today', 'month', 'refunds', 'failed']), tab, 'tab')) };
  }

  @Get('payments/:id/suggestions')
  async suggestions(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Query('q') q?: string) {
    await this.perms.assertObject(ctx, 'payment', 'read');
    return { data: await this.recon.suggestions(ctx, id, q) };
  }

  @Post('payments/:id/match') @HttpCode(200)
  async match(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    await this.perms.assertObject(ctx, 'payment', 'update');
    const b = parse(z.object({ invoiceId: z.string().uuid(), sendReceipt: z.boolean().default(false), rememberPayer: z.boolean().default(false) }), body);
    return { data: await this.recon.match(ctx, id, b) };
  }

  @Post('payments/record')
  async record(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    await this.perms.assertObject(ctx, 'payment', 'create');
    const b = parse(z.object({ amountMinor: z.string().regex(/^\d+$/), currency: z.string().regex(/^[A-Z]{3}$/).optional(), payerName: z.string().min(1).max(200), method: z.enum(['bank_transfer', 'cash', 'cheque', 'card', 'ussd']), reference: z.string().max(120).optional(), narration: z.string().max(300).optional() }), body);
    return { data: await this.recon.record(ctx, b) };
  }

  @Get('payment-links')
  async listLinks(@Ctx() ctx: RequestContext, @Query('invoiceId', ParseUUIDPipe) invoiceId: string) {
    await this.perms.assertObject(ctx, 'invoice', 'read');
    return { data: await this.payments.listLinks(ctx, invoiceId) };
  }

  @Post('payment-links')
  async createLink(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    this.perms.assertFlag(ctx, PermissionFlag.PAYMENT_LINK_CREATE);
    return { data: await this.payments.createLink(ctx, parse(LinkBody, body)) };
  }

  @Post('payment-links/:id/cancel') @HttpCode(200)
  async cancel(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    this.perms.assertFlag(ctx, PermissionFlag.PAYMENT_LINK_CREATE);
    return { data: await this.payments.cancelLink(ctx, id) };
  }
}

type RawBodyRequest = Request & { rawBody?: Buffer };

/**
 * Gateway webhooks. Authenticated by the gateway signature, not a bearer token; the tenant is the slug in the URL.
 * The body is verified against `rawBody` when the app captures it, else against the canonical JSON of the parsed body.
 */
@ApiExcludeController()
@Controller('payments/webhooks')
export class PaymentWebhookController {
  constructor(private readonly payments: PaymentsService) {}

  @Post(':provider/:tenant') @HttpCode(200)
  async hook(@Req() req: RawBodyRequest, @Param('provider') provider: string, @Param('tenant') tenant: string, @Headers() headers: Record<string, string | undefined>, @Body() body: Record<string, unknown>) {
    const tenantId = await this.payments.tenantIdBySlug(tenant);
    const raw = req.rawBody ? req.rawBody.toString('utf8') : JSON.stringify(body ?? {});
    return this.payments.handleWebhook(tenantId, provider, raw, headers, body ?? {});
  }
}
