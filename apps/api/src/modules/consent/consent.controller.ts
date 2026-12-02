import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Req } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { z } from 'zod';
import { PermissionFlag } from '@kasuwa/shared';
import { Ctx, TenantRoute } from '../../core/auth/guards';
import { sql } from 'drizzle-orm';
import { DbService, row, type Tx } from '../../core/db/db.service';
import { notFound, parse } from '../../core/http/problem';
import { PermissionService } from '../../core/permissions/permission.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { CONSENT_CHANNELS, CONSENT_PURPOSES, type ConsentChannel } from './consent.port';
import { ConsentService } from './consent.service';
import { DndService } from './dnd.service';
import { OptinService } from '../compliance/optin.service';

const Channel = z.enum(CONSENT_CHANNELS);
const Uuid = z.string().uuid();
const Hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

const SettingsBody = z.object({
  optInMode: z.boolean().optional(),
  defaultCountry: z.string().length(2).transform((s) => s.toUpperCase()).optional(),
  defaultTimezone: z.string().min(1).optional(),
  quietHours: z.record(z.string(), z.object({ start: Hhmm.optional(), end: Hhmm.optional(), timeZone: z.string().optional() })).optional(),
  regime: z.enum(['NDPA', 'POPIA', 'KENYA_DPA']).optional(),
  dsarDays: z.record(z.string(), z.number().int().min(1).max(365)).optional(),
});
const GrantBody = z.object({
  purpose: z.string().min(1).max(100), channel: z.union([Channel, z.literal('ALL')]), lawfulBasis: z.string().optional(),
  source: z.string().max(200).optional(), textVersion: z.string().max(100).optional(), evidence: z.record(z.string(), z.unknown()).optional(),
  expiresAt: z.string().datetime().nullable().optional(),
});
const WithdrawBody = GrantBody.pick({ purpose: true, channel: true, source: true, textVersion: true, evidence: true });
const LAWFUL = z.enum(['CONSENT', 'CONTRACT', 'LEGAL_OBLIGATION', 'VITAL_INTERESTS', 'PUBLIC_TASK', 'LEGITIMATE_INTEREST']);
const ProcessingBody = z.object({
  lawfulBasis: LAWFUL, purpose: z.string().max(100).optional(), noticeVersion: z.string().max(100).optional(), noticeText: z.string().max(4000).optional(), source: z.string().max(200).optional(),
});
const PointGrant = GrantBody.extend({ address: z.string().min(3).max(320) });
const PointWithdraw = WithdrawBody.extend({ address: z.string().min(3).max(320) });
const CheckBody = z.object({ personId: Uuid, channel: Channel, purpose: z.enum(CONSENT_PURPOSES), address: z.string().optional() });
const DndAdd = z.object({ numbers: z.array(z.string().min(3)).min(1).max(5000), source: z.enum(['TENANT', 'NCC', 'CUSTOMER_REQUEST']).default('TENANT'), reason: z.string().max(500).optional() });
const DndImport = z.object({ csv: z.string().min(1), source: z.enum(['TENANT', 'NCC', 'CUSTOMER_REQUEST']).default('NCC') });

@ApiTags('consent')
@Controller('consent')
@TenantRoute()
export class ConsentController {
  constructor(
    private readonly dbs: DbService,
    private readonly consent: ConsentService,
    private readonly dnd: DndService,
    private readonly permissions: PermissionService,
    private readonly optin: OptinService,
  ) {}

  private admin(ctx: RequestContext): void {
    this.permissions.assertFlag(ctx, PermissionFlag.COMPLIANCE_ADMIN);
  }

  private async assertPerson(tx: Tx, personId: string): Promise<void> {
    if (!(await row(tx, sql`select 1 from person where id = ${personId} and deleted_at is null`))) throw notFound('Person not found');
  }

  @Get('settings')
  @ApiOperation({ summary: 'Consent and quiet-hours settings of the tenant' })
  async settings(@Ctx() ctx: RequestContext) {
    return { data: await this.dbs.withTenantTx(ctx, (tx) => this.consent.settings(tx)) };
  }

  @Post('optin-requests')
  @HttpCode(200)
  @ApiOperation({ summary: 'Ask contacts to confirm their consent (double opt-in) by email, SMS or WhatsApp' })
  async sendOptin(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    this.admin(ctx);
    return { data: await this.optin.send(ctx, body) };
  }

  @Get('optin-requests')
  @ApiOperation({ summary: 'Recent opt-in requests and their state' })
  async optinRequests(@Ctx() ctx: RequestContext) {
    this.admin(ctx);
    return { data: await this.optin.list(ctx) };
  }

  @Get('optin-summary')
  @ApiOperation({ summary: 'Pending, confirmed and failed opt-in requests (counts)' })
  async optinSummary(@Ctx() ctx: RequestContext) {
    this.admin(ctx);
    return { data: await this.optin.summary(ctx) };
  }

  @Get('summary')
  @ApiOperation({ summary: 'Headline consent and DND figures for the settings pages (counts only)' })
  async summary(@Ctx() ctx: RequestContext) {
    return { data: await this.dbs.withTenantTx(ctx, (tx) => this.consent.summary(tx)) };
  }

  @Put('settings')
  @ApiOperation({ summary: 'Update opt-in mode (POPIA s.69), default country, quiet hours and DSAR clocks' })
  async updateSettings(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    this.admin(ctx);
    return { data: await this.consent.updateSettings(ctx, parse(SettingsBody, body)) };
  }

  @Get('people/:personId')
  @ApiOperation({ summary: 'Consent ledger, current standing and communication preferences of a contact' })
  async person(@Ctx() ctx: RequestContext, @Param('personId', ParseUUIDPipe) personId: string) {
    return {
      data: await this.dbs.withTenantTx(ctx, async (tx) => {
        await this.permissions.assertObject(ctx, 'person', 'read', tx);
        await this.permissions.assertObject(ctx, 'consentRecord', 'read', tx);
        await this.assertPerson(tx, personId);
        // Both bases side by side: permission to communicate (ledger, per channel and purpose) and the lawful basis to process.
        const ledger = await this.consent.ledger(tx, personId);
        return { standing: this.consent.standingOf(ledger), ledger, preferences: await this.consent.preferences(tx, personId), processing: await this.consent.processing(tx, personId) };
      }),
    };
  }

  @Post('people/:personId/processing')
  @ApiOperation({ summary: 'Record the lawful basis for processing the data of a contact (separate from permission to communicate)' })
  async setProcessing(@Ctx() ctx: RequestContext, @Param('personId', ParseUUIDPipe) personId: string, @Body() body: unknown) {
    const b = parse(ProcessingBody, body);
    return { data: await this.dbs.withTenantTx(ctx, async (tx) => { await this.permissions.assertObject(ctx, 'person', 'update', tx); await this.assertPerson(tx, personId); return this.consent.recordProcessingBasis(ctx, tx, { personId, ...b }); }) };
  }

  // ---- leads and contact points ------------------------------------------------

  private async assertLead(tx: Tx, leadId: string): Promise<void> {
    if (!(await row(tx, sql`select 1 from lead where id = ${leadId} and deleted_at is null`))) throw notFound('Lead not found');
  }

  @Get('leads/:leadId')
  @ApiOperation({ summary: 'Consent ledger, standing and processing basis recorded against a lead (and its contact points)' })
  async lead(@Ctx() ctx: RequestContext, @Param('leadId', ParseUUIDPipe) leadId: string) {
    return {
      data: await this.dbs.withTenantTx(ctx, async (tx) => {
        await this.permissions.assertObject(ctx, 'lead', 'read', tx);
        await this.permissions.assertObject(ctx, 'consentRecord', 'read', tx);
        await this.assertLead(tx, leadId);
        const ledger = await this.consent.leadLedger(tx, leadId);
        return { standing: this.consent.standingOf(ledger), ledger, processing: await this.consent.leadProcessing(tx, leadId) };
      }),
    };
  }

  @Post('leads/:leadId/grant')
  @ApiOperation({ summary: 'Record a consent grant against a lead' })
  async leadGrant(@Ctx() ctx: RequestContext, @Param('leadId', ParseUUIDPipe) leadId: string, @Body() body: unknown, @Req() req: Request) {
    const b = parse(GrantBody.extend({ address: z.string().max(320).optional() }), body);
    const { address, ...rest } = b;
    return { data: await this.dbs.withTenantTx(ctx, async (tx) => { await this.permissions.assertObject(ctx, 'lead', 'update', tx); await this.assertLead(tx, leadId); return this.consent.grant(ctx, tx, { leadId, contactPoint: address, ...rest, ipAddress: req.ip }); }) };
  }

  @Post('leads/:leadId/withdraw')
  @ApiOperation({ summary: 'Record a withdrawal of consent against a lead' })
  async leadWithdraw(@Ctx() ctx: RequestContext, @Param('leadId', ParseUUIDPipe) leadId: string, @Body() body: unknown, @Req() req: Request) {
    const b = parse(WithdrawBody.extend({ address: z.string().max(320).optional() }), body);
    const { address, ...rest } = b;
    return { data: await this.dbs.withTenantTx(ctx, async (tx) => { await this.permissions.assertObject(ctx, 'lead', 'update', tx); await this.assertLead(tx, leadId); return this.consent.withdraw(ctx, tx, { leadId, contactPoint: address, ...rest, ipAddress: req.ip }); }) };
  }

  @Post('leads/:leadId/processing')
  @ApiOperation({ summary: 'Record the lawful basis for processing the data of a lead' })
  async leadProcessing(@Ctx() ctx: RequestContext, @Param('leadId', ParseUUIDPipe) leadId: string, @Body() body: unknown) {
    const b = parse(ProcessingBody, body);
    return { data: await this.dbs.withTenantTx(ctx, async (tx) => { await this.permissions.assertObject(ctx, 'lead', 'update', tx); await this.assertLead(tx, leadId); return this.consent.recordProcessingBasis(ctx, tx, { leadId, ...b }); }) };
  }

  @Get('contact-points')
  @ApiOperation({ summary: 'Consent rows recorded on one email address or phone number, whoever uses it' })
  async contactPoint(@Ctx() ctx: RequestContext, @Query('address') address: string) {
    return {
      data: await this.dbs.withTenantTx(ctx, async (tx) => {
        await this.permissions.assertObject(ctx, 'consentRecord', 'read', tx);
        const r = await this.consent.contactPointLedger(tx, address ?? '');
        return { ...r, standing: this.consent.standingOf(r.ledger) };
      }),
    };
  }

  @Post('contact-points/grant')
  @ApiOperation({ summary: 'Record a consent grant on an email address or phone number' })
  async pointGrant(@Ctx() ctx: RequestContext, @Body() body: unknown, @Req() req: Request) {
    const { address, ...b } = parse(PointGrant, body);
    return { data: await this.dbs.withTenantTx(ctx, async (tx) => { await this.permissions.assertObject(ctx, 'consentRecord', 'create', tx); return this.consent.grant(ctx, tx, { contactPoint: address, ...b, ipAddress: req.ip }); }) };
  }

  @Post('contact-points/withdraw')
  @ApiOperation({ summary: 'Record an opt-out on an email address or phone number: it applies to every record that uses it' })
  async pointWithdraw(@Ctx() ctx: RequestContext, @Body() body: unknown, @Req() req: Request) {
    const { address, ...b } = parse(PointWithdraw, body);
    return { data: await this.dbs.withTenantTx(ctx, async (tx) => { await this.permissions.assertObject(ctx, 'consentRecord', 'create', tx); return this.consent.withdraw(ctx, tx, { contactPoint: address, ...b, ipAddress: req.ip }); }) };
  }

  @Post('people/:personId/grant')
  @ApiOperation({ summary: 'Record a consent grant with evidence (source, IP, text version)' })
  async grant(@Ctx() ctx: RequestContext, @Param('personId', ParseUUIDPipe) personId: string, @Body() body: unknown, @Req() req: Request) {
    const b = parse(GrantBody, body);
    return { data: await this.dbs.withTenantTx(ctx, async (tx) => { await this.assertPerson(tx, personId); return this.consent.grant(ctx, tx, { personId, ...b, ipAddress: req.ip }); }) };
  }

  @Post('people/:personId/withdraw')
  @ApiOperation({ summary: 'Record a withdrawal of consent (new ledger row)' })
  async withdraw(@Ctx() ctx: RequestContext, @Param('personId', ParseUUIDPipe) personId: string, @Body() body: unknown, @Req() req: Request) {
    const b = parse(WithdrawBody, body);
    return { data: await this.dbs.withTenantTx(ctx, async (tx) => { await this.assertPerson(tx, personId); return this.consent.withdraw(ctx, tx, { personId, ...b, ipAddress: req.ip }); }) };
  }

  @Put('people/:personId/preferences')
  @ApiOperation({ summary: 'Per-channel communication preferences of a contact' })
  async preferences(@Ctx() ctx: RequestContext, @Param('personId', ParseUUIDPipe) personId: string, @Body() body: unknown) {
    const prefs = parse(z.record(z.string(), z.boolean()), body) as Partial<Record<ConsentChannel, boolean>>;
    return {
      data: await this.dbs.withTenantTx(ctx, async (tx) => {
        await this.permissions.assertObject(ctx, 'person', 'update', tx);
        return this.consent.setPreferences(ctx, tx, personId, prefs);
      }),
    };
  }

  @Post('check')
  @HttpCode(200)
  @ApiOperation({ summary: 'canContact: consent + DND + quiet hours decision for a person, channel and purpose' })
  async check(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    const b = parse(CheckBody, body);
    await this.dbs.withTenantTx(ctx, (tx) => this.permissions.assertObject(ctx, 'person', 'read', tx));
    const decision = await this.consent.canContact(b.personId, b.channel, b.purpose, { ctx, address: b.address });
    if (decision.reason === 'person_not_found') throw notFound('Person not found');
    return { data: decision };
  }

  @Get('quiet-hours')
  @ApiOperation({ summary: 'Quiet-hours state for a number or ISO country code' })
  async quiet(@Ctx() ctx: RequestContext, @Query('number') number: string) {
    return { data: await this.consent.quietHours(number ?? '', { ctx }) };
  }

  // ---- DND ---------------------------------------------------------------------

  @Get('dnd')
  @ApiOperation({ summary: 'Tenant DND list and NCC registry entries' })
  async dndList(@Ctx() ctx: RequestContext, @Query('search') search?: string, @Query('source') source?: string, @Query('limit') limit?: string, @Query('offset') offset?: string) {
    return this.dnd.list(ctx, { search, source, limit: limit ? Number(limit) : undefined, offset: offset ? Number(offset) : undefined });
  }

  @Post('dnd')
  @HttpCode(200)
  @ApiOperation({ summary: 'Add numbers (any format) to the DND list' })
  async dndAdd(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    this.admin(ctx);
    const b = parse(DndAdd, body);
    return { data: await this.dbs.withTenantTx(ctx, (tx) => this.dnd.addNumbers(ctx, tx, b.numbers.map((value) => ({ value })), b.source, b.reason)) };
  }

  @Post('dnd/import')
  @HttpCode(200)
  @ApiOperation({ summary: 'Import a DND / NCC registry CSV (one number per row)' })
  async dndImport(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    this.admin(ctx);
    const b = parse(DndImport, body);
    return { data: await this.dnd.importCsv(ctx, b.csv, b.source) };
  }

  @Post('dnd/sync-registry')
  @HttpCode(200)
  @ApiOperation({ summary: 'Pull the NCC registry through the driver (stub until the API is integrated)' })
  async dndSync(@Ctx() ctx: RequestContext) {
    this.admin(ctx);
    return { data: await this.dnd.syncFromRegistry(ctx) };
  }

  @Delete('dnd/:id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Remove a DND entry' })
  async dndRemove(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    this.admin(ctx);
    await this.dnd.remove(ctx, id);
  }
}
