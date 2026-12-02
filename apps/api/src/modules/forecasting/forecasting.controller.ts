import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { PermissionFlag } from '@kasuwa/shared';
import { z } from 'zod';
import { Ctx, TenantRoute } from '../../core/auth/guards';
import { badRequest, forbidden, parse } from '../../core/http/problem';
import type { RequestContext } from '../../core/request-context/request-context';
import { requireFlag } from '../insights/access';
import { FiscalService } from './fiscal.service';
import { ForecastRemindersService } from './forecast-reminders.service';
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
  lockWeekday: z.number().int().min(0).max(6).optional(), lockTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM').optional(),
  lockWeeksBeforeEnd: z.number().int().min(0).max(52).optional(), reminderHours: z.number().int().min(1).max(336).optional(),
  allowOwnSubmission: z.boolean().optional(), allowAdjustments: z.boolean().optional(), showQuotas: z.boolean().optional(),
  lockTimeZone: z.string().max(64).refine((tz) => { try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true; } catch { return false; } }, 'Unknown time zone').optional(),
});

function requireManager(ctx: RequestContext): void {
  if (!ctx.permissionFlags.has(PermissionFlag.FORECAST_ADJUST) && !ctx.permissionFlags.has(PermissionFlag.REVENUE_ADMIN)) throw forbidden('FORECAST_ADJUST permission required');
}

@ApiTags('forecasting')
@Controller()
@TenantRoute()
export class ForecastingController {
  constructor(private readonly fiscal: FiscalService, private readonly forecast: ForecastService, private readonly home: HomeFiguresService, private readonly reminders: ForecastRemindersService) {}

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

  @Get('forecast/periods/:periodId/lock')
  async lock(@Ctx() ctx: RequestContext, @Param('periodId', ParseUUIDPipe) periodId: string) {
    return { data: await this.forecast.lockOf(ctx, await this.fiscal.get(ctx, periodId)) };
  }

  /** A manager reopens a locked period for up to a week (default 48 hours). */
  @Post('forecast/periods/:periodId/reopen') @HttpCode(200)
  async reopen(@Ctx() ctx: RequestContext, @Param('periodId', ParseUUIDPipe) periodId: string, @Body() body: unknown) {
    const b = parse(z.object({ hours: z.number().int().min(1).max(168).default(48), reason: z.string().trim().min(1).max(300).optional() }), body ?? {}, 'Reopen');
    return { data: await this.forecast.reopen(ctx, periodId, b) };
  }

  /** A manager nudges reps who have not submitted, ahead of the automatic reminder. Nobody is reminded twice in a day. */
  @Post('forecast/periods/:periodId/remind') @HttpCode(200)
  async remind(@Ctx() ctx: RequestContext, @Param('periodId', ParseUUIDPipe) periodId: string) {
    requireManager(ctx);
    const period = await this.fiscal.get(ctx, periodId);
    const lock = await this.forecast.lockOf(ctx, period);
    if (lock.locked) throw badRequest('This period is locked');
    return { data: { reminded: await this.reminders.remind(ctx, period, (await this.forecast.getSettings(ctx)).lockTimeZone, lock.lockAt) } };
  }

  /** `lockAt: null` goes back to the default rule. */
  @Put('forecast/periods/:periodId/lock')
  async setLock(@Ctx() ctx: RequestContext, @Param('periodId', ParseUUIDPipe) periodId: string, @Body() body: unknown) {
    const b = parse(z.object({ lockAt: z.string().datetime({ offset: true }).nullable() }), body, 'Lock');
    return { data: await this.forecast.setLockAt(ctx, periodId, b.lockAt) };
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

  @Get('forecast/accuracy')
  async accuracy(@Ctx() ctx: RequestContext, @Query('periodId', ParseUUIDPipe) periodId: string) {
    return { data: await this.forecast.accuracy(ctx, periodId) };
  }

  /** CSV with `email` and `amount` columns (whole currency units); replaces each listed member's quota for the period. */
  @Post('forecast/quotas/:periodId/import') @HttpCode(200)
  async importQuotas(@Ctx() ctx: RequestContext, @Param('periodId', ParseUUIDPipe) periodId: string, @Body() body: unknown) {
    const b = parse(z.object({ csv: z.string().min(1).max(1_000_000), currency: z.string().regex(/^[A-Z]{3}$/).optional() }), body, 'Quota import');
    return { data: await this.forecast.importQuotas(ctx, periodId, b.csv, b.currency) };
  }

  @Get('forecast/quotas/:periodId')
  async quotaSummary(@Ctx() ctx: RequestContext, @Param('periodId', ParseUUIDPipe) periodId: string) {
    const r = await this.forecast.byRole(ctx, periodId);
    return { data: r.rows.map((x) => ({ memberId: x.memberId, name: x.name, quota: x.quota, derived: x.quotaDerived, closed: x.adjusted.CLOSED, attainmentPct: x.attainmentPct })) };
  }
}
