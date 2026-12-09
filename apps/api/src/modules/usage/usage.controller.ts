import { Body, Controller, Delete, ForbiddenException, Get, Param, Post, Put, Query } from '@nestjs/common';
import { PermissionFlag } from '@kasuwa/shared';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DbService, row } from '../../core/db/db.service';
import { getRequestContext } from '../../core/request-context/request-context';
import { tenantRoute } from './route';
import { UsageService } from './usage.service';

const LimitBody = z.object({
  id: z.string().uuid().optional(),
  kind: z.enum(['rate', 'quota', 'stock']),
  metric: z.string().min(1),
  subjectType: z.enum(['tenant', 'member', 'api_key', 'agent', 'workflow', 'logic_function']).default('tenant'),
  subjectId: z.string().uuid().nullable().default(null),
  windowUnit: z.enum(['second', 'minute', 'hour', 'day', 'week', 'month', 'billing_period']).nullable().default(null),
  windowSize: z.number().int().min(1).default(1),
  maxValue: z.number().nonnegative(),
  enabled: z.boolean().default(true),
});

function requireBilling() {
  const ctx = getRequestContext();
  if (!ctx.permissionFlags.has(PermissionFlag.BILLING)) throw new ForbiddenException('BILLING permission required');
  return ctx;
}

@tenantRoute()
@Controller('usage')
export class UsageController {
  constructor(private readonly usage: UsageService, private readonly db: DbService) {}

  /** Same rule as the instance admin console: the user flag, or an address listed in INSTANCE_ADMIN_EMAILS. */
  private async isInstanceAdmin(userId: string): Promise<boolean> {
    const u = await this.db.withGlobalTx((tx) => row<{ email: string; is_instance_admin: boolean }>(tx, sql`select email, is_instance_admin from "user" where id = ${userId}`));
    if (!u) return false;
    const env = (process.env.INSTANCE_ADMIN_EMAILS ?? '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);
    return u.is_instance_admin || env.includes(u.email.toLowerCase());
  }

  @Get('balance')
  async balance() {
    return { data: await this.usage.balance(getRequestContext().tenantId) };
  }

  @Get('overview')
  async overview() {
    return { data: await this.usage.overview(getRequestContext().tenantId) };
  }

  @Get('summary')
  async summary(@Query('days') days?: string) {
    return { data: await this.usage.summary(getRequestContext().tenantId, days ? Number(days) : 30) };
  }

  @Post('grants')
  async grant(@Body() body: unknown) {
    const ctx = requireBilling();
    const b = z.object({ kind: z.enum(['trial', 'topup', 'compensation', 'plan']), amount: z.number().positive(), expiresAt: z.string().datetime().optional(), note: z.string().optional() }).parse(body);
    // Paid credits come through /billing/topups; handing them out free is for development and the instance operator.
    if ((b.kind === 'topup' || b.kind === 'plan') && process.env.NODE_ENV === 'production' && !(await this.isInstanceAdmin(ctx.userId))) {
      throw new ForbiddenException('Credit top-ups are paid for through billing');
    }
    return { data: await this.usage.grant(ctx.tenantId, b.kind, b.amount, { expiresAt: b.expiresAt ? new Date(b.expiresAt) : null, note: b.note, createdBy: ctx.userId }) };
  }

  @Get('limits')
  async limits() {
    return { data: await this.usage.listLimits(getRequestContext().tenantId) };
  }

  @Put('limits')
  async upsertLimit(@Body() body: unknown) {
    const ctx = requireBilling();
    return { data: await this.usage.upsertLimit(ctx.tenantId, LimitBody.parse(body)) };
  }

  @Delete('limits/:id')
  async deleteLimit(@Param('id') id: string) {
    const ctx = requireBilling();
    await this.usage.deleteLimit(ctx.tenantId, id);
    return { data: { ok: true } };
  }

  @Post('limits/:id/override')
  async override(@Param('id') id: string, @Body() body: unknown) {
    const ctx = requireBilling();
    const b = z.object({ maxValue: z.number().nonnegative(), expiresAt: z.string().datetime(), subjectId: z.string().uuid().nullable().default(null) }).parse(body);
    return { data: await this.usage.addOverride(ctx.tenantId, id, b.maxValue, new Date(b.expiresAt), b.subjectId, ctx.userId) };
  }

  @Put('allowances/:memberId')
  async allowance(@Param('memberId') memberId: string, @Body() body: unknown) {
    const ctx = requireBilling();
    const b = z.object({ amount: z.number().nonnegative(), period: z.enum(['day', 'week', 'month']).default('month') }).parse(body);
    await this.usage.setAllowance(ctx.tenantId, memberId, b.amount, b.period);
    return { data: { ok: true } };
  }

  @Put('rates')
  async rates(@Body() body: unknown) {
    const ctx = requireBilling();
    const b = z.object({ rateTable: z.record(z.string(), z.number().nonnegative()), rolloverCap: z.number().nullable().optional(), currency: z.string().length(3).optional(), creditPriceMinor: z.number().positive().optional() }).parse(body);
    await this.usage.setRateTable(ctx.tenantId, b.rateTable, b);
    return { data: { ok: true } };
  }
}
