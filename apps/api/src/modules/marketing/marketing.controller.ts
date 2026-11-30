import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { PermissionFlag } from '@kasuwa/shared';
import { z } from 'zod';
import { Ctx, TenantRoute } from '../../core/auth/guards';
import { badRequest, parse } from '../../core/http/problem';
import { PermissionService } from '../../core/permissions/permission.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { AbExperimentsService } from './ab-experiments.service';
import { AbTestService } from './ab-tests.service';
import { AttributionReportsService } from './attribution-reports.service';
import { AttributionService } from './attribution.service';
import { BroadcastsService } from './broadcasts.service';
import { MarketingSettingsService } from './marketing-settings.service';
import { MarketingEventsService } from './events.service';
import { EnrolInput, JourneysService } from './journeys.service';
import { OptOutService } from './optout.service';
import { MarketingScreensService, ReminderInput } from './screens.service';
import { MarketingOverviewService } from './overview.service';
import { ScoringService } from './scoring.service';
import { VisitorsService } from './visitors.service';

const uuid = new ParseUUIDPipe();
/** `?version=3` filters journey reads to one version; anything else means all versions. */
const versionParam = (v?: string): number | undefined => (v && /^\d{1,6}$/.test(v) && Number(v) > 0 ? Number(v) : undefined);

/**
 * Marketing actions. Definitions (journeys, segments, forms, events...) are standard objects served by the generic records API;
 * these routes cover what records cannot: activation, enrolment, scoring, sending, attribution and tracking.
 * Configuration needs MARKETING_MANAGE, anything that messages people needs MARKETING_SEND.
 */
@ApiTags('marketing')
@Controller('marketing')
export class MarketingController {
  constructor(
    private readonly journeys: JourneysService,
    private readonly scoring: ScoringService,
    private readonly attribution: AttributionService,
    private readonly ab: AbTestService,
    private readonly experiments: AbExperimentsService,
    private readonly attributionReports: AttributionReportsService,
    private readonly broadcasts: BroadcastsService,
    private readonly settingsSvc: MarketingSettingsService,
    private readonly optouts: OptOutService,
    private readonly events: MarketingEventsService,
    private readonly overview: MarketingOverviewService,
    private readonly screens: MarketingScreensService,
    private readonly visitors: VisitorsService,
    private readonly permissions: PermissionService,
  ) {}

  private manage(ctx: RequestContext): void { this.permissions.assertFlag(ctx, PermissionFlag.MARKETING_MANAGE); }
  private send(ctx: RequestContext): void { this.permissions.assertFlag(ctx, PermissionFlag.MARKETING_SEND); }

  @Get('status')
  @TenantRoute()
  status() {
    return { data: this.broadcasts.integrationStatus() };
  }

  // ---- journeys ------------------------------------------------------------------------------------------
  @Get('journeys/overview')
  @TenantRoute()
  async journeysOverview(@Ctx() ctx: RequestContext) {
    await this.permissions.assertObject(ctx, 'journey', 'read');
    return { data: await this.overview.journeysOverview(ctx) };
  }

  @Get('journeys/:id/live')
  @TenantRoute()
  async journeyLive(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string, @Query('version') version?: string) {
    await this.permissions.assertObject(ctx, 'journey', 'read');
    return { data: await this.overview.journeyLive(ctx, id, versionParam(version)) };
  }

  @Get('journeys/:id/versions')
  @TenantRoute()
  async journeyVersions(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string) {
    await this.permissions.assertObject(ctx, 'journey', 'read');
    return { data: await this.journeys.versions(ctx, id) };
  }

  @Get('journeys/:id/draft')
  @TenantRoute()
  async journeyDraft(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string) {
    await this.permissions.assertObject(ctx, 'journey', 'read');
    return { data: await this.journeys.getDraft(ctx, id) };
  }

  @Put('journeys/:id/draft')
  @TenantRoute()
  async saveJourneyDraft(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string, @Body() body: unknown) {
    this.manage(ctx);
    return { data: await this.journeys.saveDraft(ctx, id, body) };
  }

  @Delete('journeys/:id/draft')
  @TenantRoute()
  @HttpCode(200)
  async discardJourneyDraft(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string) {
    this.manage(ctx);
    await this.journeys.discardDraft(ctx, id);
    return { data: { ok: true } };
  }

  @Post('journeys/:id/publish-changes')
  @TenantRoute()
  @HttpCode(200)
  async publishJourneyChanges(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string) {
    this.manage(ctx);
    return { data: await this.journeys.publishChanges(ctx, id) };
  }

  @Post('journeys/validate')
  @TenantRoute()
  async validate(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    await this.permissions.assertObject(ctx, 'journey', 'read');
    return { data: { problems: this.journeys.validate((body as { definition?: unknown })?.definition) } };
  }

  @Post('journeys/:id/activate')
  @TenantRoute()
  async activate(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string) {
    this.manage(ctx);
    return { data: await this.journeys.activate(ctx, id) };
  }

  @Post('journeys/:id/pause')
  @TenantRoute()
  async pause(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string) {
    this.manage(ctx);
    await this.journeys.setStatus(ctx, id, 'paused');
    return { data: { status: 'paused' } };
  }

  @Post('journeys/:id/archive')
  @TenantRoute()
  async archive(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string) {
    this.manage(ctx);
    await this.journeys.setStatus(ctx, id, 'archived');
    return { data: { status: 'archived' } };
  }

  @Post('journeys/:id/enrol')
  @TenantRoute()
  async enrol(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string, @Body() body: unknown) {
    this.send(ctx);
    return { data: await this.journeys.enrolMany(ctx, id, parse(EnrolInput, body).personIds) };
  }

  @Get('journeys/:id/enrolments')
  @TenantRoute()
  async enrolments(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string, @Query('status') status?: string, @Query('version') version?: string) {
    await this.permissions.assertObject(ctx, 'journey', 'read');
    return { data: await this.journeys.enrolments(ctx, id, status, 100, versionParam(version)) };
  }

  @Get('journeys/:id/stats')
  @TenantRoute()
  async journeyStats(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string) {
    await this.permissions.assertObject(ctx, 'journey', 'read');
    return { data: await this.journeys.stats(ctx, id) };
  }

  @Post('journeys/enrolments/:enrolmentId/exit')
  @TenantRoute()
  async exit(@Ctx() ctx: RequestContext, @Param('enrolmentId', uuid) enrolmentId: string) {
    this.send(ctx);
    await this.journeys.exitEnrolment(ctx, enrolmentId);
    return { data: { ok: true } };
  }

  // ---- scoring -------------------------------------------------------------------------------------------
  @Get('scoring/rules')
  @TenantRoute()
  async rules(@Ctx() ctx: RequestContext) {
    await this.permissions.assertObject(ctx, 'person', 'read');
    return { data: await this.scoring.listRules(ctx) };
  }

  @Post('scoring/rules')
  @TenantRoute()
  async createRule(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    this.manage(ctx);
    return { data: await this.scoring.createRule(ctx, body) };
  }

  @Put('scoring/rules/:id')
  @TenantRoute()
  async updateRule(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string, @Body() body: unknown) {
    this.manage(ctx);
    await this.scoring.updateRule(ctx, id, body);
    return { data: { ok: true } };
  }

  @Delete('scoring/rules/:id')
  @TenantRoute()
  async deleteRule(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string) {
    this.manage(ctx);
    await this.scoring.deleteRule(ctx, id);
    return { data: { ok: true } };
  }

  @Get('scoring/config')
  @TenantRoute()
  async config(@Ctx() ctx: RequestContext) {
    await this.permissions.assertObject(ctx, 'person', 'read');
    return { data: await this.scoring.config(ctx) };
  }

  @Put('scoring/config')
  @TenantRoute()
  async setConfig(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    this.manage(ctx);
    return { data: await this.scoring.setConfig(ctx, body) };
  }

  /** Rule score and the AI score side by side (the AI score appears once its module is bound). */
  @Get('scoring/people/:personId')
  @TenantRoute()
  async personScore(@Ctx() ctx: RequestContext, @Param('personId', uuid) personId: string) {
    await this.permissions.assertObject(ctx, 'person', 'read');
    return { data: await this.scoring.scoreOf(ctx, personId) };
  }

  @Post('scoring/people/:personId/recompute')
  @TenantRoute()
  async recompute(@Ctx() ctx: RequestContext, @Param('personId', uuid) personId: string) {
    this.manage(ctx);
    return { data: await this.scoring.recomputePerson(ctx.tenantId, personId) };
  }

  // ---- attribution ---------------------------------------------------------------------------------------
  @Get('attribution/influence')
  @TenantRoute()
  async influence(@Ctx() ctx: RequestContext, @Query() q: Record<string, string>) {
    await this.permissions.assertObject(ctx, 'opportunity', 'read');
    return { data: await this.attribution.influence(ctx, q) };
  }

  @Get('attribution/overview')
  @TenantRoute()
  async attributionOverview(@Ctx() ctx: RequestContext, @Query() q: Record<string, string>) {
    await this.permissions.assertObject(ctx, 'opportunity', 'read');
    return { data: await this.attributionReports.overview(ctx, q) };
  }

  @Get('attribution/costs')
  @TenantRoute()
  async attributionCosts(@Ctx() ctx: RequestContext) {
    this.manage(ctx);
    return { data: await this.attributionReports.listCosts(ctx) };
  }

  @Post('attribution/costs')
  @TenantRoute()
  async attributionAddCost(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    this.manage(ctx);
    return { data: await this.attributionReports.addCost(ctx, body) };
  }

  @Get('attribution/campaigns/:key')
  @TenantRoute()
  async attributionCampaign(@Ctx() ctx: RequestContext, @Param('key') key: string, @Query() q: Record<string, string>) {
    await this.permissions.assertObject(ctx, 'opportunity', 'read');
    return { data: await this.attributionReports.campaign(ctx, key, q) };
  }

  @Get('attribution/:object/:id')
  @TenantRoute()
  async touchSummary(@Ctx() ctx: RequestContext, @Param('object') object: string, @Param('id', uuid) id: string) {
    if (object !== 'person' && object !== 'opportunity') throw badRequest('object must be person or deal (opportunity)');
    await this.permissions.assertObject(ctx, object, 'read');
    return { data: await this.attribution.summary(ctx, object, id) };
  }

  @Get('attribution/people/:id/touches')
  @TenantRoute()
  async touches(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string) {
    await this.permissions.assertObject(ctx, 'person', 'read');
    return { data: await this.attribution.touches(ctx, id) };
  }

  // ---- A/B tests on email campaigns ----------------------------------------------------------------------
  @Get('campaigns/:id/ab-test')
  @TenantRoute()
  async abGet(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string) {
    this.manage(ctx);
    return { data: await this.ab.get(ctx, id) };
  }

  @Put('campaigns/:id/ab-test')
  @TenantRoute()
  async abSet(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string, @Body() body: unknown) {
    this.manage(ctx);
    return { data: await this.ab.configure(ctx, id, body) };
  }

  @Post('campaigns/:id/ab-test/start')
  @TenantRoute()
  async abStart(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string) {
    this.send(ctx);
    return { data: await this.ab.start(ctx, id) };
  }

  @Post('campaigns/:id/ab-test/winner')
  @TenantRoute()
  async abWinner(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string, @Body() body: unknown) {
    this.send(ctx);
    return { data: await this.ab.pickWinner(ctx, id, parse(z.object({ variantId: z.string().uuid() }), body).variantId) };
  }

  // ---- A/B tests on WhatsApp and SMS (W18-C) -------------------------------------------------------------
  @Get('ab-tests/overview')
  @TenantRoute()
  async abOverview(@Ctx() ctx: RequestContext) {
    this.manage(ctx);
    return { data: await this.experiments.overview(ctx) };
  }

  @Post('ab-tests')
  @TenantRoute()
  async abCreate(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    this.manage(ctx);
    return { data: await this.experiments.create(ctx, body) };
  }

  @Get('ab-tests/:id')
  @TenantRoute()
  async abDetail(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string) {
    this.manage(ctx);
    return { data: await this.experiments.detail(ctx, id) };
  }

  @Put('ab-tests/:id')
  @TenantRoute()
  async abUpdate(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string, @Body() body: unknown) {
    this.manage(ctx);
    return { data: await this.experiments.update(ctx, id, body) };
  }

  @Delete('ab-tests/:id')
  @TenantRoute()
  async abRemove(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string) {
    this.manage(ctx);
    await this.experiments.remove(ctx, id);
    return { data: { ok: true } };
  }

  @Post('ab-tests/:id/start')
  @TenantRoute()
  async abRun(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string) {
    this.send(ctx);
    return { data: await this.experiments.start(ctx, id) };
  }

  @Post('ab-tests/:id/send-winner')
  @TenantRoute()
  async abSendWinner(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string, @Body() body: unknown) {
    this.send(ctx);
    return { data: await this.experiments.sendWinner(ctx, id, body) };
  }

  @Post('ab-tests/:id/end')
  @TenantRoute()
  async abEnd(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string) {
    this.send(ctx);
    return { data: await this.experiments.end(ctx, id) };
  }

  // ---- broadcasts ----------------------------------------------------------------------------------------
  @Get('broadcasts')
  @TenantRoute()
  async broadcastList(@Ctx() ctx: RequestContext) {
    this.manage(ctx);
    return { data: await this.broadcasts.list(ctx) };
  }

  @Get('broadcasts/overview')
  @TenantRoute()
  async broadcastsOverview(@Ctx() ctx: RequestContext) {
    this.manage(ctx);
    return { data: await this.overview.broadcastsOverview(ctx) };
  }

  @Get('broadcasts/rate/:channel')
  @TenantRoute()
  async broadcastRate(@Ctx() ctx: RequestContext, @Param('channel') channel: string) {
    this.manage(ctx);
    return { data: await this.broadcasts.unitRate(ctx, channel === 'sms' ? 'sms' : 'whatsapp') };
  }

  @Get('broadcasts/:id/results')
  @TenantRoute()
  async broadcastResults(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string) {
    this.manage(ctx);
    return { data: await this.overview.broadcastResults(ctx, id) };
  }

  @Get('broadcasts/:id')
  @TenantRoute()
  async broadcastGet(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string) {
    this.manage(ctx);
    return { data: await this.broadcasts.detail(ctx, id) };
  }

  @Patch('broadcasts/:id')
  @TenantRoute()
  async broadcastUpdate(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string, @Body() body: unknown) {
    this.manage(ctx);
    await this.permissions.assertObject(ctx, 'segment', 'read');
    return { data: await this.broadcasts.update(ctx, id, body) };
  }

  @Post('broadcasts')
  @TenantRoute()
  async broadcastCreate(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    this.manage(ctx);
    await this.permissions.assertObject(ctx, 'segment', 'read');
    return { data: await this.broadcasts.create(ctx, body) };
  }

  @Get('broadcasts/:id/estimate')
  @TenantRoute()
  async broadcastEstimate(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string) {
    this.manage(ctx);
    return { data: await this.broadcasts.estimate(ctx, id) };
  }

  @Get('broadcasts/:id/stats')
  @TenantRoute()
  async broadcastStats(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string) {
    this.manage(ctx);
    return { data: await this.broadcasts.stats(ctx, id) };
  }

  @Post('broadcasts/:id/start')
  @TenantRoute()
  async broadcastStart(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string, @Body() body: unknown) {
    this.send(ctx);
    const b = parse(z.object({ at: z.string().datetime().optional(), overBudgetConfirmed: z.boolean().optional() }), body ?? {});
    return { data: await this.broadcasts.start(ctx, id, b.at ? new Date(b.at) : undefined, { overBudgetConfirmed: b.overBudgetConfirmed }) };
  }

  @Post('broadcasts/:id/cancel')
  @TenantRoute()
  async broadcastCancel(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string) {
    this.send(ctx);
    await this.broadcasts.cancel(ctx, id);
    return { data: { ok: true } };
  }

  @Put('broadcasts/rates')
  @TenantRoute()
  async setRate(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    this.manage(ctx);
    await this.broadcasts.setRate(ctx, body);
    return { data: { ok: true } };
  }

  /** "Send a test to my WhatsApp": goes to the signed-in member's own phone; never counted in results, the cap or the budget. */
  @Post('test-send')
  @TenantRoute()
  async testSend(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    this.send(ctx);
    return { data: await this.broadcasts.testSend(ctx, body) };
  }

  // ---- sending controls (frequency cap, budgets) ------------------------------------------------------------
  @Get('settings')
  @TenantRoute()
  async marketingSettings(@Ctx() ctx: RequestContext) {
    return { data: await this.settingsSvc.get(ctx) };
  }

  @Put('settings')
  @TenantRoute()
  async setMarketingSettings(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    this.manage(ctx);
    return { data: await this.settingsSvc.put(ctx, body) };
  }

  // ---- opt-outs ------------------------------------------------------------------------------------------
  /** The channel layer posts every inbound message here; a keyword takes effect within this request. */
  @Post('optouts/inbound')
  @TenantRoute()
  async inbound(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    this.send(ctx);
    return { data: await this.optouts.handleInbound(ctx.tenantId, body) };
  }

  @Get('optouts/keywords')
  @TenantRoute()
  async keywords(@Ctx() ctx: RequestContext) {
    this.manage(ctx);
    return { data: { custom: await this.optouts.customKeywords(ctx), all: await this.optouts.keywords(ctx.tenantId) } };
  }

  @Post('optouts/keywords')
  @TenantRoute()
  async addKeyword(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    this.manage(ctx);
    await this.optouts.addKeyword(ctx, body);
    return { data: { ok: true } };
  }

  @Delete('optouts/keywords/:keyword')
  @TenantRoute()
  async removeKeyword(@Ctx() ctx: RequestContext, @Param('keyword') keyword: string) {
    this.manage(ctx);
    await this.optouts.removeKeyword(ctx, keyword);
    return { data: { ok: true } };
  }

  // ---- sequences, forms and events screens (read models) ---------------------------------------------------
  @Get('sequences/overview')
  @TenantRoute()
  async sequencesOverview(@Ctx() ctx: RequestContext) {
    await this.permissions.assertObject(ctx, 'sequence', 'read');
    return { data: await this.screens.sequencesOverview(ctx) };
  }

  @Get('sequences/:id/detail')
  @TenantRoute()
  async sequenceDetail(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string) {
    await this.permissions.assertObject(ctx, 'sequence', 'read');
    return { data: await this.screens.sequenceDetail(ctx, id) };
  }

  @Get('forms/overview')
  @TenantRoute()
  async formsOverview(@Ctx() ctx: RequestContext, @Query('days') days?: string) {
    await this.permissions.assertObject(ctx, 'marketingForm', 'read');
    return { data: await this.screens.formsOverview(ctx, days ? Number(days) || 30 : undefined) };
  }

  @Get('forms/:id/summary')
  @TenantRoute()
  async formSummary(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string) {
    await this.permissions.assertObject(ctx, 'marketingForm', 'read');
    return { data: await this.screens.formSummary(ctx, id) };
  }

  @Get('events/overview')
  @TenantRoute()
  async eventsOverview(@Ctx() ctx: RequestContext) {
    await this.permissions.assertObject(ctx, 'marketingEvent', 'read');
    return { data: await this.screens.eventsOverview(ctx) };
  }

  @Get('events/:id/detail')
  @TenantRoute()
  async eventDetail(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string) {
    await this.permissions.assertObject(ctx, 'marketingEvent', 'read');
    return { data: await this.screens.eventDetail(ctx, id) };
  }

  @Get('events/:id/attendees')
  @TenantRoute()
  async attendees(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string, @Query('search') search?: string, @Query('status') status?: string, @Query('openDeal') openDeal?: string) {
    await this.permissions.assertObject(ctx, 'eventRegistration', 'read');
    return { data: await this.screens.attendees(ctx, id, { search, status, openDeal }) };
  }

  @Post('events/:id/reminders')
  @TenantRoute()
  async addReminder(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string, @Body() body: unknown) {
    await this.permissions.assertObject(ctx, 'marketingEvent', 'update');
    return { data: await this.screens.addReminder(ctx, id, parse(ReminderInput, body)) };
  }

  @Delete('event-reminders/:id')
  @TenantRoute()
  async deleteReminder(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string) {
    await this.permissions.assertObject(ctx, 'marketingEvent', 'update');
    await this.screens.deleteReminder(ctx, id);
    return { data: { ok: true } };
  }

  @Get('events/:id/costs')
  @TenantRoute()
  async eventCosts(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string) {
    await this.permissions.assertObject(ctx, 'marketingEvent', 'read');
    return { data: await this.screens.eventCosts(ctx, id) };
  }

  @Post('events/:id/costs')
  @TenantRoute()
  async addEventCost(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string, @Body() body: unknown) {
    await this.permissions.assertObject(ctx, 'marketingEvent', 'update');
    return { data: await this.screens.addEventCost(ctx, id, body) };
  }

  @Delete('events/:id/costs/:costId')
  @TenantRoute()
  async deleteEventCost(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string, @Param('costId', uuid) costId: string) {
    await this.permissions.assertObject(ctx, 'marketingEvent', 'update');
    await this.screens.deleteEventCost(ctx, id, costId);
    return { data: { ok: true } };
  }

  // ---- events --------------------------------------------------------------------------------------------
  @Get('events/:id/registrations')
  @TenantRoute()
  async registrations(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string, @Query('status') status?: string) {
    await this.permissions.assertObject(ctx, 'marketingEvent', 'read');
    return { data: await this.events.registrations(ctx, id, status) };
  }

  @Get('events/:id/stats')
  @TenantRoute()
  async eventStats(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string) {
    await this.permissions.assertObject(ctx, 'marketingEvent', 'read');
    return { data: await this.events.stats(ctx, id) };
  }

  @Post('events/:id/close-out')
  @TenantRoute()
  async closeOut(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string) {
    await this.permissions.assertObject(ctx, 'marketingEvent', 'update');
    return { data: await this.events.closeOut(ctx, id) };
  }

  @Post('registrations/:id/check-in')
  @TenantRoute()
  async checkIn(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string) {
    await this.permissions.assertObject(ctx, 'eventRegistration', 'update');
    return { data: await this.events.checkIn(ctx, id) };
  }

  @Post('registrations/:id/cancel')
  @TenantRoute()
  async cancelRegistration(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string) {
    await this.permissions.assertObject(ctx, 'eventRegistration', 'update');
    await this.events.cancel(ctx, id);
    return { data: { ok: true } };
  }

  // ---- web tracking --------------------------------------------------------------------------------------
  @Get('tracking/site')
  @TenantRoute()
  async site(@Ctx() ctx: RequestContext) {
    this.manage(ctx);
    const key = await this.visitors.siteKey(ctx);
    const base = process.env.PUBLIC_BASE_URL ?? 'http://localhost:4100';
    return { data: { siteKey: key, snippet: `<script src="${base}/api/v1/public/track/${key}/k.js" async></script>` } };
  }

  /** Appends the identification token so a click from an email tells the snippet who is visiting. */
  @Post('tracking/link')
  @TenantRoute()
  async link(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    this.send(ctx);
    const b = parse(z.object({ personId: z.string().uuid(), url: z.string().url() }), body);
    await this.permissions.assertObject(ctx, 'person', 'read');
    const u = new URL(b.url);
    u.searchParams.set('kct', await this.visitors.linkToken(ctx, b.personId));
    return { data: { url: u.toString() } };
  }

  @Get('tracking/people/:id/visits')
  @TenantRoute()
  async visits(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string) {
    await this.permissions.assertObject(ctx, 'person', 'read');
    return { data: await this.visitors.visits(ctx, id) };
  }

}
