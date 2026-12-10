import { Body, Controller, Delete, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { badRequest } from '../../core/http/problem';
import { PermissionFlag } from '@kasuwa/shared';
import { Ctx } from '../../core/auth/guards';
import type { RequestContext } from '../../core/request-context/request-context';
import { requireFlag, TenantRoute } from '../common/foundation';
import { Portal, PortalRequire, PortalRoute, type PortalPrincipal } from '../portal/portal-auth';
import { DealRegistrationService } from './deal-registrations.service';
import { LeadDistributionService, leadSchema } from './lead-distribution.service';
import { MdfService } from './mdf.service';
import { PartnerPortalService } from './partner-portal.service';
import { parse } from '../../core/http/problem';

/** Staff side of the partner programme (PARTNERS_MANAGE). Partner records themselves use the generic records API. */
@Controller('partners')
@TenantRoute()
export class PartnersAdminController {
  constructor(private readonly deals: DealRegistrationService, private readonly mdf: MdfService, private readonly leads: LeadDistributionService) {}

  private g(ctx: RequestContext): RequestContext {
    requireFlag(ctx, PermissionFlag.PARTNERS_MANAGE);
    return ctx;
  }

  @Get('deals') async listDeals(@Ctx() ctx: RequestContext, @Query('status') status?: string, @Query('partnerId') partnerId?: string) { return { data: await this.deals.listAll(this.g(ctx), { status, partnerId }) }; }
  @Get('deals/:id') async deal(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) { return { data: await this.deals.getForStaff(this.g(ctx), id) }; }
  @Post('deals/:id/decision') @HttpCode(200) async decideDeal(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) { return { data: await this.deals.decide(this.g(ctx), id, body) }; }
  @Post('deals/:id/convert') @HttpCode(200) async convert(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) { return { data: await this.deals.convert(this.g(ctx), id) }; }

  @Get('mdf') async listMdf(@Ctx() ctx: RequestContext, @Query('status') status?: string, @Query('partnerId') partnerId?: string) { return { data: await this.mdf.listAll(this.g(ctx), { status, partnerId }) }; }
  @Post('mdf/:id/decision') @HttpCode(200) async decideMdf(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) { return { data: await this.mdf.decide(this.g(ctx), id, body) }; }
  @Post('mdf/:id/paid') @HttpCode(200) async paid(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) { return { data: await this.mdf.markPaid(this.g(ctx), id) }; }

  @Get('lead-rules') async rules(@Ctx() ctx: RequestContext) { return { data: await this.leads.rules(this.g(ctx)) }; }
  @Post('lead-rules') async createRule(@Ctx() ctx: RequestContext, @Body() body: unknown) { return { data: await this.leads.saveRule(this.g(ctx), body) }; }
  @Put('lead-rules/:id') async updateRule(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) { return { data: await this.leads.saveRule(this.g(ctx), body, id) }; }
  @Delete('lead-rules/:id') @HttpCode(204) async deleteRule(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) { await this.leads.deleteRule(this.g(ctx), id); }
  @Get('leads') async assignments(@Ctx() ctx: RequestContext, @Query('status') status?: string) { return { data: await this.leads.listAll(this.g(ctx), { status }) }; }
  @Post('leads/distribute') async distribute(@Ctx() ctx: RequestContext, @Body() body: unknown) { return { data: await this.leads.distribute(this.g(ctx).tenantId, parse(leadSchema, body)) }; }
  /** Runs the time-based jobs now: protection windows lapse and unanswered lead offers move on. */
  @Post('maintenance') @HttpCode(200) async maintenance(@Ctx() ctx: RequestContext) {
    this.g(ctx);
    return { data: { dealsExpired: await this.deals.expireDue(ctx.tenantId), leadsExpired: await this.leads.expireDue(ctx.tenantId) } };
  }
}

/** Partner portal routes (`/portal/partner/*`): every query is scoped to the caller's own partner. */
@Controller('portal/partner')
@PortalRoute({ kind: 'partner' })
export class PartnerPortalController {
  constructor(private readonly deals: DealRegistrationService, private readonly mdf: MdfService, private readonly leads: LeadDistributionService, private readonly portal: PartnerPortalService) {}

  @Get('overview') async overview(@Portal() p: PortalPrincipal) { return { data: await this.portal.overview(p) }; }

  @Get('deals') @PortalRequire({ kind: 'partner', perms: ['partner.deals'] }) async listDeals(@Portal() p: PortalPrincipal, @Query('status') status?: string) { return { data: await this.deals.list(p, { status }) }; }
  @Post('deals') @PortalRequire({ kind: 'partner', perms: ['partner.deals'] }) async createDeal(@Portal() p: PortalPrincipal, @Body() body: unknown) { return { data: await this.deals.create(p, body) }; }
  @Get('deals/:id') @PortalRequire({ kind: 'partner', perms: ['partner.deals'] }) async deal(@Portal() p: PortalPrincipal, @Param('id', ParseUUIDPipe) id: string) { return { data: await this.deals.get(p, id) }; }
  @Put('deals/:id') @PortalRequire({ kind: 'partner', perms: ['partner.deals'] }) async updateDeal(@Portal() p: PortalPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) { return { data: await this.deals.update(p, id, body) }; }
  @Post('deals/:id/submit') @HttpCode(200) @PortalRequire({ kind: 'partner', perms: ['partner.deals'] }) async submitDeal(@Portal() p: PortalPrincipal, @Param('id', ParseUUIDPipe) id: string) { return { data: await this.deals.submit(p, id) }; }
  @Post('deals/:id/withdraw') @HttpCode(200) @PortalRequire({ kind: 'partner', perms: ['partner.deals'] }) async withdrawDeal(@Portal() p: PortalPrincipal, @Param('id', ParseUUIDPipe) id: string) { return { data: await this.deals.withdraw(p, id) }; }

  @Get('leads') @PortalRequire({ kind: 'partner', perms: ['partner.leads'] }) async myLeads(@Portal() p: PortalPrincipal) { return { data: await this.leads.listForPartner(p) }; }
  @Post('leads/:id/accept') @HttpCode(200) @PortalRequire({ kind: 'partner', perms: ['partner.leads'] }) async accept(@Portal() p: PortalPrincipal, @Param('id', ParseUUIDPipe) id: string) { return { data: await this.leads.respond(p, id, 'accept') }; }
  @Post('leads/:id/reject') @HttpCode(200) @PortalRequire({ kind: 'partner', perms: ['partner.leads'] }) async reject(@Portal() p: PortalPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) { return { data: await this.leads.respond(p, id, 'reject', body) }; }

  @Get('mdf') @PortalRequire({ kind: 'partner', perms: ['partner.mdf'] }) async listMdf(@Portal() p: PortalPrincipal) { return { data: await this.mdf.list(p) }; }
  @Post('mdf') @PortalRequire({ kind: 'partner', perms: ['partner.mdf'] }) async createMdf(@Portal() p: PortalPrincipal, @Body() body: unknown) { return { data: await this.mdf.create(p, body) }; }
  @Get('mdf/:id') @PortalRequire({ kind: 'partner', perms: ['partner.mdf'] }) async getMdf(@Portal() p: PortalPrincipal, @Param('id', ParseUUIDPipe) id: string) { return { data: await this.mdf.get(p, id) }; }
  @Post('mdf/:id/submit') @HttpCode(200) @PortalRequire({ kind: 'partner', perms: ['partner.mdf'] }) async submitMdf(@Portal() p: PortalPrincipal, @Param('id', ParseUUIDPipe) id: string) { return { data: await this.mdf.submit(p, id) }; }
  /** Raw body upload (octet-stream, max 10 MB) of a proof file; name and type travel in headers. */
  @Post('mdf-files') @PortalRequire({ kind: 'partner', perms: ['partner.mdf'] })
  async uploadEvidence(@Portal() p: PortalPrincipal, @Req() req: Request, @Headers('x-file-name') name?: string, @Headers('x-file-type') type?: string) {
    if (!name) throw badRequest('X-File-Name header is required');
    const data = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    return { data: await this.mdf.uploadEvidence(p, { name: decodeURIComponent(name), mimeType: type ?? 'application/octet-stream', data }) };
  }
  @Post('mdf/:id/claim') @HttpCode(200) @PortalRequire({ kind: 'partner', perms: ['partner.mdf'] }) async claim(@Portal() p: PortalPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) { return { data: await this.mdf.claim(p, id, body) }; }

  @Get('assets') @PortalRequire({ kind: 'partner', perms: ['partner.assets'] }) async assets(@Portal() p: PortalPrincipal) { return { data: await this.portal.assets(p) }; }
  @Get('assets/:id/download') @PortalRequire({ kind: 'partner', perms: ['partner.assets'] }) async download(@Portal() p: PortalPrincipal, @Param('id', ParseUUIDPipe) id: string) { return { data: await this.portal.assetDownload(p, id) }; }
  @Get('opportunities') @PortalRequire({ kind: 'partner', perms: ['partner.opportunities'] }) opportunities(@Portal() p: PortalPrincipal) { return this.portal.opportunities(p); }
  @Get('quotes/:id') @PortalRequire({ kind: 'partner', perms: ['partner.opportunities'] }) async quote(@Portal() p: PortalPrincipal, @Param('id', ParseUUIDPipe) id: string) { return { data: await this.portal.quote(p, id) }; }
  @Get('team') @PortalRequire({ kind: 'partner', perms: ['partner.team'] }) async team(@Portal() p: PortalPrincipal) { return { data: await this.portal.team(p) }; }
  @Post('referrals') @HttpCode(201) @PortalRequire({ kind: 'partner', perms: ['partner.referrals'] }) async referral(@Portal() p: PortalPrincipal, @Body() body: unknown) { return { data: await this.portal.referral(p, body) }; }
}
