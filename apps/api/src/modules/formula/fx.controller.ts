import { Body, Controller, Delete, Get, HttpCode, Post, Put, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { PermissionFlag } from '@kasuwa/shared';
import { Ctx, TenantRoute } from '../../core/auth/guards';
import { DbService } from '../../core/db/db.service';
import { badRequest, parse } from '../../core/http/problem';
import { PermissionService } from '../../core/permissions/permission.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { FxService, StubFxProvider } from './fx';

const Currency = z.string().regex(/^[A-Z]{3}$/, 'ISO 4217 code');
const RatesBody = z.object({
  rates: z.array(z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), base: Currency, quote: Currency, rate: z.number().positive() })).min(1).max(500),
});

/** Corporate currency and dated exchange rates. Reads are open to members; changes need DATA_MODEL. */
@ApiTags('fx')
@Controller('fx')
@TenantRoute()
export class FxController {
  constructor(
    private readonly dbs: DbService,
    private readonly fx: FxService,
    private readonly permissions: PermissionService,
  ) {}

  @Get('settings')
  async settings(@Ctx() ctx: RequestContext) {
    return { data: await this.dbs.withTenantTx(ctx, (tx) => this.fx.getSettings(tx)) };
  }

  @Put('settings')
  async setSettings(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    this.permissions.assertFlag(ctx, PermissionFlag.DATA_MODEL);
    const { corporateCurrency } = parse(z.object({ corporateCurrency: Currency }), body);
    return {
      data: await this.dbs.withTenantTx(ctx, async (tx) => {
        await this.fx.setCorporateCurrency(tx, ctx.tenantId, corporateCurrency);
        return this.fx.getSettings(tx);
      }),
    };
  }

  @Get('rates')
  async rates(@Ctx() ctx: RequestContext, @Query('base') base?: string, @Query('quote') quote?: string) {
    return { data: await this.dbs.withTenantTx(ctx, (tx) => this.fx.listRates(tx, { base, quote })) };
  }

  @Put('rates')
  async upsert(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    this.permissions.assertFlag(ctx, PermissionFlag.DATA_MODEL);
    const { rates } = parse(RatesBody, body);
    if (rates.some((r) => r.base === r.quote)) throw badRequest('base and quote must differ');
    const n = await this.dbs.withTenantTx(ctx, (tx) => this.fx.upsertRates(tx, ctx.tenantId, rates.map((r) => ({ ...r, source: 'manual' }))));
    return { data: { upserted: n } };
  }

  @Delete('rates')
  @HttpCode(204)
  async remove(@Ctx() ctx: RequestContext, @Query('date') date: string, @Query('base') base: string, @Query('quote') quote: string) {
    this.permissions.assertFlag(ctx, PermissionFlag.DATA_MODEL);
    parse(z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), base: Currency, quote: Currency }), { date, base, quote });
    await this.dbs.withTenantTx(ctx, (tx) => this.fx.deleteRate(tx, date, base, quote));
  }

  /** Pulls rates from the configured provider (stub driver until a real feed is wired). */
  @Post('sync')
  @HttpCode(200)
  async sync(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    this.permissions.assertFlag(ctx, PermissionFlag.DATA_MODEL);
    const { date, base, quotes } = parse(z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), base: Currency, quotes: z.array(Currency).min(1) }), body);
    const n = await this.dbs.withTenantTx(ctx, (tx) => this.fx.syncFromProvider(tx, ctx.tenantId, new StubFxProvider(), date, base, quotes));
    return { data: { upserted: n } };
  }
}
