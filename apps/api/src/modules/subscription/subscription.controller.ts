import { Body, Controller, ForbiddenException, Get, Headers, HttpCode, Param, Post, Req } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { PermissionFlag } from '@kasuwa/shared';
import type { Request } from 'express';
import { z } from 'zod';
import { badRequest } from '../../core/http/problem';
import { getRequestContext } from '../../core/request-context/request-context';
import { tenantRoute } from '../usage/route';
import { SubscriptionService } from './subscription.service';

const PlanBody = z.object({ planId: z.string().min(1).max(40), returnUrl: z.string().url().optional() });
const TopUpBody = z.object({ credits: z.number().int().positive(), returnUrl: z.string().url().optional() });

function requireBilling() {
  const ctx = getRequestContext();
  if (!ctx.permissionFlags.has(PermissionFlag.BILLING)) throw new ForbiddenException('BILLING permission required');
  return ctx;
}

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const r = schema.safeParse(body);
  if (!r.success) throw badRequest('Invalid request', r.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })));
  return r.data;
}

/** Plans, invoices and card payments for the workspace's own Kasuwa subscription and credit top-ups. */
@tenantRoute()
@Controller('billing')
export class SubscriptionController {
  constructor(private readonly subs: SubscriptionService) {}

  @Get('plans')
  async plans() { return { data: await this.subs.plans() }; }

  @Get('subscription')
  async subscription() { return { data: await this.subs.subscription(getRequestContext()) }; }

  @Get('invoices')
  async invoices() { return { data: await this.subs.invoices(requireBilling()) }; }

  @Post('subscription')
  async change(@Body() body: unknown) {
    const ctx = requireBilling();
    const b = parse(PlanBody, body);
    return { data: await this.subs.changePlan(ctx, b.planId, b.returnUrl) };
  }

  @Post('topups')
  async topUp(@Body() body: unknown) {
    const ctx = requireBilling();
    const b = parse(TopUpBody, body);
    return { data: await this.subs.topUp(ctx, b.credits, b.returnUrl) };
  }

  /** Development only (log gateway): marks an open invoice as paid. Answers 404 anywhere else. */
  @Post('invoices/:id/simulate-payment')
  async simulate(@Param('id') id: string) { return { data: await this.subs.simulatePayment(requireBilling(), id) }; }
}

type RawBodyRequest = Request & { rawBody?: Buffer };

/** Gateway callbacks for the platform account. Authenticated by the gateway signature, not a bearer token. */
@ApiExcludeController()
@Controller('billing/webhooks')
export class SubscriptionWebhookController {
  constructor(private readonly subs: SubscriptionService) {}

  @Post(':provider') @HttpCode(200)
  async hook(@Req() req: RawBodyRequest, @Param('provider') provider: string, @Headers() headers: Record<string, string | undefined>, @Body() body: Record<string, unknown>) {
    const raw = req.rawBody ? req.rawBody.toString('utf8') : JSON.stringify(body ?? {});
    return this.subs.handleWebhook(provider, raw, headers, body ?? {});
  }
}
