import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { PermissionFlag } from '@kasuwa/shared';
import { z } from 'zod';
import { Ctx, TenantRoute } from '../../core/auth/guards';
import { badRequest, parse } from '../../core/http/problem';
import type { RequestContext } from '../../core/request-context/request-context';
import { requireFlag } from '../insights/access';
import { FiscalService } from './fiscal.service';
import { WEEK_PATTERNS } from './fiscal.logic';
import { FORECAST_CATEGORIES } from './forecast.logic';
import { ForecastService } from './forecast.service';
import { HOME_RANGES } from './home-figures.logic';
import { HomeFiguresService } from './home-figures.service';

const Date10 = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const PeriodDefSchema = z.object({
  fiscalYear: z.number().int().min(1990).max(2200), kind: z.enum(['YEAR', 'QUARTER', 'PERIOD']), number: z.number().int().min(1).max(60),
  name: z.string().min(1).max(80), startsOn: Date10, endsOn: Date10,
});
const CalendarSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('STANDARD'), startMonth: z.number().int().min(1).max(12).default(1), years: z.array(z.number().int().min(1990).max(2200)).min(1).max(10) }),
  z.object({ kind: z.literal('WEEKS'), pattern: z.enum(WEEK_PATTERNS), years: z.array(z.object({ fiscalYear: z.number().int(), yearStart: Date10 })).min(1).max(10) }),
  z.object({ kind: z.literal('CUSTOM'), periods: z.array(PeriodDefSchema).min(1).max(500) }),
]);
const Category = z.enum(FORECAST_CATEGORIES);
const SettingsSchema = z.object({
  stageMap: z.record(z.string(), z.enum([...FORECAST_CATEGORIES, 'OMITTED'])).optional(),
  amountField: z.string().min(1).optional(), dateField: z.string().min(1).optional(), ownerField: z.string().min(1).optional(),
  periodKind: z.enum(['QUARTER', 'PERIOD']).optional(),
});

@ApiTags('forecasting')
@Controller()
@TenantRoute()
export class ForecastingController {
  constructor(private readonly fiscal: FiscalService, private readonly forecast: ForecastService, private readonly home: HomeFiguresService) {}

  // ---- fiscal calendar ----
  @Get('fiscal/calendar')
  async calendar(@Ctx() ctx: RequestContext) {
    return { data: await this.fiscal.getCalendar(ctx) };
  }

  @Put('fiscal/calendar')
  async setCalendar(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    requireFlag(ctx, PermissionFlag.REVENUE_ADMIN);
    return { data: await this.fiscal.setCalendar(ctx, parse(CalendarSchema, body, 'Calendar')) };
  }

  @Get('fiscal/periods')
  async periods(@Ctx() ctx: RequestContext, @Query('kind') kind?: string, @Query('year') year?: string) {
    const k = kind ? parse(z.enum(['YEAR', 'QUARTER', 'PERIOD']), kind, 'kind') : undefined;
    return { data: await this.fiscal.list(ctx, { kind: k, year: year ? Number(year) : undefined }) };
  }

  @Get('fiscal/current')
  async current(@Ctx() ctx: RequestContext, @Query('kind') kind = 'QUARTER') {
    return { data: await this.fiscal.current(ctx, parse(z.enum(['YEAR', 'QUARTER', 'PERIOD']), kind, 'kind')) };
  }

  // ---- forecast ----
  @Get('forecast/settings')
  async settings(@Ctx() ctx: RequestContext) {
    return { data: await this.forecast.getSettings(ctx) };
  }

  @Put('forecast/settings')
  async setSettings(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    requireFlag(ctx, PermissionFlag.REVENUE_ADMIN);
    return { data: await this.forecast.setSettings(ctx, parse(SettingsSchema, body, 'Settings')) };
  }

  /** Figures behind the Home dashboards: one period, one currency (converted with the stored FX rates). `noRate` lists currencies that could not be converted. */
  @Get('forecast/home/currencies')
  async homeCurrencies(@Ctx() ctx: RequestContext) {
    return { data: await this.home.currencies(ctx) };
  }

  @Get('forecast/home')
  async homeFigures(@Ctx() ctx: RequestContext, @Query('range') range = '7d', @Query('currency') currency?: string, @Query('scope') scope = 'me') {
    const q = parse(z.object({ range: z.enum(HOME_RANGES), currency: z.string().regex(/^[A-Z]{3}$/, 'ISO 4217 code').optional(), scope: z.enum(['me', 'team']) }), { range, currency, scope }, 'Query');
    return { data: await this.home.figures(ctx, q) };
  }

  @Get('forecast')
  async get(@Ctx() ctx: RequestContext, @Query('periodId', ParseUUIDPipe) periodId: string, @Query('view') view = 'role') {
    if (view === 'territory') return { data: await this.forecast.byTerritory(ctx, periodId) };
    if (view !== 'role') throw badRequest('view must be "role" or "territory"');
    return { data: await this.forecast.byRole(ctx, periodId) };
  }

  @Get('forecast/drilldown')
  async drilldown(
    @Ctx() ctx: RequestContext,
    @Query('periodId', ParseUUIDPipe) periodId: string,
    @Query('memberId', ParseUUIDPipe) memberId: string,
    @Query('category') category?: string,
    @Query('includeTeam') includeTeam?: string,
  ) {
    return { data: await this.forecast.drilldown(ctx, { periodId, memberId, category: category ? parse(Category, category, 'category') : undefined, includeTeam: includeTeam === 'true' }) };
  }

  @Get('forecast/trend')
  async trend(@Ctx() ctx: RequestContext, @Query('periodId', ParseUUIDPipe) periodId: string) {
    return { data: await this.forecast.trend(ctx, periodId) };
  }

  @Post('forecast/submissions') @HttpCode(200)
  async submit(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    const b = parse(z.object({ periodId: z.string().uuid(), memberId: z.string().uuid().optional() }), body, 'Submission');
    return { data: await this.forecast.submit(ctx, b.periodId, b.memberId) };
  }

  @Post('forecast/adjustments')
  async adjust(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    const b = parse(z.object({ periodId: z.string().uuid(), memberId: z.string().uuid(), category: Category, amountMinor: z.number().int().min(0), note: z.string().max(500).optional() }), body, 'Adjustment');
    return { data: await this.forecast.adjust(ctx, b) };
  }

  @Get('forecast/adjustments')
  async history(@Ctx() ctx: RequestContext, @Query('periodId', ParseUUIDPipe) periodId: string, @Query('memberId') memberId?: string) {
    return { data: await this.forecast.history(ctx, periodId, memberId ? parse(z.string().uuid(), memberId, 'memberId') : undefined) };
  }

  @Get('forecast/quotas/:periodId')
  async quotaSummary(@Ctx() ctx: RequestContext, @Param('periodId', ParseUUIDPipe) periodId: string) {
    const r = await this.forecast.byRole(ctx, periodId);
    return { data: r.rows.map((x) => ({ memberId: x.memberId, name: x.name, quota: x.quota, derived: x.quotaDerived, closed: x.adjusted.CLOSED, attainmentPct: x.attainmentPct })) };
  }
}
