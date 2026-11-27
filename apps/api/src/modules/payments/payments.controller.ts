import { Body, Controller, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, Put, Req } from '@nestjs/common';
import { ApiExcludeController, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { z } from 'zod';
import { PermissionFlag } from '@kasuwa/shared';
import { Ctx, TenantRoute } from '../../core/auth/guards';
import { parse } from '../../core/http/problem';
import { PermissionService } from '../../core/permissions/permission.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { PaymentsService } from './payments.service';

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
