import { Body, Controller, Delete, Get, Headers, HttpCode, Ip, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req, UseGuards } from '@nestjs/common';

import type { Request } from 'express';
import { PermissionFlag } from '@kasuwa/shared';
import { Ctx, Throttle, ThrottleGuard } from '../../core/auth/guards';
import { badRequest } from '../../core/http/problem';
import type { RequestContext } from '../../core/request-context/request-context';
import { requireFlag, TenantRoute } from '../common/foundation';
import { featureOn, Portal, PortalRequire, PortalRoute, type PortalPrincipal } from './portal-auth';
import { PortalAuthService } from './portal-auth.service';
import { PortalCustomerService } from './portal-customer.service';
import { PortalSelfServeService } from './portal-selfserve.service';
import { PortalService } from './portal.service';

/** Admin side (tenant members with PORTALS_MANAGE). */
@Controller('portals')
@TenantRoute()
export class PortalAdminController {
  constructor(private readonly svc: PortalService, private readonly selfServe: PortalSelfServeService) {}

  private guard(ctx: RequestContext): RequestContext {
    requireFlag(ctx, PermissionFlag.PORTALS_MANAGE);
    return ctx;
  }

  @Get() async list(@Ctx() ctx: RequestContext) { return { data: await this.svc.list(this.guard(ctx)) }; }
  @Post() async create(@Ctx() ctx: RequestContext, @Body() body: unknown) { return { data: await this.svc.create(this.guard(ctx), body) }; }
  @Get(':id') async get(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) { return { data: await this.svc.get(this.guard(ctx), id) }; }
  @Patch(':id') async update(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) { return { data: await this.svc.update(this.guard(ctx), id, body) }; }
  @Delete(':id') @HttpCode(204) async remove(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) { await this.svc.remove(this.guard(ctx), id); }

  @Put(':id/domain') async setDomain(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: { host?: string | null }) {
    return { data: await this.svc.setDomain(this.guard(ctx), id, body.host ?? null) };
  }
  @Post(':id/domain/verify') @HttpCode(200) async verifyDomain(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) { return { data: await this.svc.verifyDomain(this.guard(ctx), id) }; }

  @Post(':id/sso/test') @HttpCode(200) async ssoTest(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) { return { data: await this.svc.testSso(this.guard(ctx), id) }; }

  @Get(':id/callbacks') async callbacks(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) { return { data: await this.selfServe.listCallbacks(this.guard(ctx), id) }; }
  @Patch(':id/callbacks/:cid') async callback(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Param('cid', ParseUUIDPipe) cid: string, @Body() body: { status?: string }) { return { data: await this.selfServe.setCallbackStatus(this.guard(ctx), id, cid, body.status) }; }

  @Get(':id/roles') async roles(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) { return { data: await this.svc.roles(this.guard(ctx), id) }; }
  @Post(':id/roles') async saveRole(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) { return { data: await this.svc.saveRole(this.guard(ctx), id, body) }; }
  @Delete(':id/roles/:key') @HttpCode(204) async deleteRole(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Param('key') key: string) { await this.svc.deleteRole(this.guard(ctx), id, key); }

  @Get(':id/users') async users(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) { return { data: await this.svc.users(this.guard(ctx), id) }; }
  @Post(':id/users') async invite(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) { return { data: await this.svc.invite(this.guard(ctx), id, body) }; }
  @Patch(':id/users/:userId') async updateUser(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Param('userId', ParseUUIDPipe) userId: string, @Body() body: unknown) {
    return { data: await this.svc.updateUser(this.guard(ctx), id, userId, body) };
  }
  @Post(':id/users/:userId/resend') @HttpCode(204) async resend(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Param('userId', ParseUUIDPipe) userId: string) { await this.svc.resendInvite(this.guard(ctx), id, userId); }
  @Delete(':id/users/:userId') @HttpCode(204) async removeUser(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Param('userId', ParseUUIDPipe) userId: string) { await this.svc.removeUser(this.guard(ctx), id, userId); }
}

const meta = (req: Request, ip: string) => ({ ip, userAgent: req.header('user-agent') });

/** Public, pre-session portal routes. Every one resolves the portal first and answers misses with the same 404. */
@Controller('portal/public')
@UseGuards(ThrottleGuard)
export class PortalPublicController {
  constructor(private readonly auth: PortalAuthService, private readonly customer: PortalCustomerService) {}

  @Get('resolve')
  async resolveHost(@Query('host') host?: string) {
    if (!host) throw badRequest('host is required');
    return { data: await this.auth.resolveHost(host) };
  }

  @Get(':tenant/:portal') async info(@Param('tenant') t: string, @Param('portal') p: string) { return { data: await this.auth.info(t, p) }; }

  @Post(':tenant/:portal/accept') @Throttle({ name: 'portal-accept', capacity: 10, perMinute: 10 })
  async accept(@Param('tenant') t: string, @Param('portal') p: string, @Body() body: unknown, @Req() req: Request, @Ip() ip: string) { return { data: await this.auth.acceptInvite(t, p, body, meta(req, ip)) }; }

  @Post(':tenant/:portal/login') @HttpCode(200) @Throttle({ name: 'portal-login', capacity: 10, perMinute: 10 })
  async login(@Param('tenant') t: string, @Param('portal') p: string, @Body() body: unknown, @Req() req: Request, @Ip() ip: string) { return { data: await this.auth.login(t, p, body, meta(req, ip)) }; }

  @Post(':tenant/:portal/otp/request') @HttpCode(202) @Throttle({ name: 'portal-otp', capacity: 5, perMinute: 5 })
  async otpRequest(@Param('tenant') t: string, @Param('portal') p: string, @Body() body: unknown) { await this.auth.requestOtp(t, p, body); return { data: { accepted: true } }; }

  @Post(':tenant/:portal/otp/verify') @HttpCode(200) @Throttle({ name: 'portal-otp-verify', capacity: 10, perMinute: 10 })
  async otpVerify(@Param('tenant') t: string, @Param('portal') p: string, @Body() body: unknown, @Req() req: Request, @Ip() ip: string) { return { data: await this.auth.verifyOtp(t, p, body, meta(req, ip)) }; }

  @Post(':tenant/:portal/sso') @HttpCode(200) @Throttle({ name: 'portal-sso', capacity: 10, perMinute: 10 })
  async sso(@Param('tenant') t: string, @Param('portal') p: string, @Body() body: unknown, @Req() req: Request, @Ip() ip: string) { return { data: await this.auth.ssoExchange(t, p, body, meta(req, ip)) }; }

  @Post(':tenant/:portal/sso/start') @HttpCode(200) @Throttle({ name: 'portal-sso', capacity: 10, perMinute: 10 })
  async ssoStart(@Param('tenant') t: string, @Param('portal') p: string, @Body() body: unknown) { return { data: await this.auth.ssoStart(t, p, body) }; }

  @Post(':tenant/:portal/sso/callback') @HttpCode(200) @Throttle({ name: 'portal-sso', capacity: 10, perMinute: 10 })
  async ssoCallback(@Param('tenant') t: string, @Param('portal') p: string, @Body() body: unknown, @Req() req: Request, @Ip() ip: string) { return { data: await this.auth.ssoCallback(t, p, body, meta(req, ip)) }; }

  @Post(':tenant/:portal/password/forgot') @HttpCode(202) @Throttle({ name: 'portal-forgot', capacity: 5, perMinute: 5 })
  async forgot(@Param('tenant') t: string, @Param('portal') p: string, @Body() body: unknown) { await this.auth.forgotPassword(t, p, body); return { data: { accepted: true } }; }

  @Get(':tenant/:portal/kb/search')
  async kbSearch(@Param('tenant') t: string, @Param('portal') p: string, @Query('q') q?: string, @Query('locale') locale = 'en') {
    const portal = await this.auth.resolve(t, p);
    if (portal.features.help === false || !(await this.customer.publicKbEnabled(portal.tenantId, portal.portalId))) return { data: [], meta: { available: false } };
    return this.customer.searchKb(portal.tenantId, locale, q);
  }

  @Get(':tenant/:portal/kb/articles/:id')
  async kbArticle(@Param('tenant') t: string, @Param('portal') p: string, @Param('id') id: string, @Query('locale') locale = 'en') {
    const portal = await this.auth.resolve(t, p);
    if (portal.features.help === false || !(await this.customer.publicKbEnabled(portal.tenantId, portal.portalId))) throw badRequest('The knowledge base is not public for this portal');
    return { data: await this.customer.article(portal.tenantId, locale, id) };
  }
}

/** Routes for any signed-in portal user, plus the customer self-service area. */
@Controller('portal')
@PortalRoute()
export class PortalSelfController {
  constructor(private readonly auth: PortalAuthService, private readonly customer: PortalCustomerService, private readonly selfServe: PortalSelfServeService) {}

  @Get('me')
  async me(@Portal() p: PortalPrincipal) {
    return {
      data: {
        id: p.portalUserId, email: p.email, name: p.name, locale: p.locale, role: p.roleKey, kind: p.portalKind, permissions: [...p.permissions].sort(),
        accountId: p.companyId, partnerId: p.partnerId, programmeIds: p.programmeIds,
        capabilities: { support: this.customer.available, invoices: p.portalKind === 'customer' && featureOn(p.features, 'invoices'), contact: p.portalKind === 'customer' && featureOn(p.features, 'contact'), callback: p.portalKind === 'customer' && featureOn(p.features, 'callback'), chat: p.portalKind === 'customer' && featureOn(p.features, 'chat'), assistant: featureOn(p.features, 'assistant') },
      },
    };
  }

  @Post('logout') @HttpCode(204) async logout(@Portal() p: PortalPrincipal) { await this.auth.logout(p); }
  @Post('password') @HttpCode(204) async password(@Portal() p: PortalPrincipal, @Body() body: unknown) { await this.auth.changePassword(p, body); }

  // ---- customer self-service (customer portals only)
  @Get('tickets') @PortalRequire({ kind: 'customer', feature: 'tickets', perms: ['tickets.read'] })
  async tickets(@Portal() p: PortalPrincipal, @Query('status') status?: string, @Query('limit') limit?: string, @Query('cursor') cursor?: string) {
    return this.customer.listTickets(p, { status, limit: limit ? Number(limit) : undefined, cursor });
  }
  @Post('tickets') @PortalRequire({ kind: 'customer', feature: 'tickets', perms: ['tickets.create'] })
  async createTicket(@Portal() p: PortalPrincipal, @Body() body: unknown) { return { data: await this.customer.createTicket(p, body) }; }
  @Get('tickets/:id') @PortalRequire({ kind: 'customer', feature: 'tickets', perms: ['tickets.read'] })
  async ticket(@Portal() p: PortalPrincipal, @Param('id', ParseUUIDPipe) id: string) { return { data: await this.customer.getTicket(p, id) }; }
  @Post('tickets/:id/replies') @PortalRequire({ kind: 'customer', feature: 'tickets', perms: ['tickets.reply'] })
  async reply(@Portal() p: PortalPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) { return { data: await this.customer.reply(p, id, body) }; }
  @Post('tickets/:id/csat') @PortalRequire({ kind: 'customer', feature: 'tickets', perms: ['csat.submit'] })
  async csat(@Portal() p: PortalPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) { return { data: await this.customer.csat(p, id, body) }; }

  /** Raw body upload (octet-stream, max 10 MB); file name and type travel in headers. */
  @Post('files') @PortalRequire({ kind: 'customer', feature: 'tickets', perms: ['tickets.create'] })
  async upload(@Portal() p: PortalPrincipal, @Req() req: Request, @Headers('x-file-name') name?: string, @Headers('x-file-type') type?: string) {
    const data = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (!name) throw badRequest('X-File-Name header is required');
    return { data: await this.customer.upload(p, { name: decodeURIComponent(name), mimeType: type ?? 'application/octet-stream', data }) };
  }

  // ---- opt-in customer features (Settings > Portals > can do)
  @Get('invoices') @PortalRequire({ kind: 'customer', feature: 'invoices', perms: ['account.users'] })
  async invoices(@Portal() p: PortalPrincipal) { return this.selfServe.invoices(p); }
  @Post('invoices/:id/pay') @HttpCode(200) @PortalRequire({ kind: 'customer', feature: 'invoices', perms: ['account.users'] })
  async payInvoice(@Portal() p: PortalPrincipal, @Param('id', ParseUUIDPipe) id: string) { return { data: await this.selfServe.payInvoice(p, id) }; }
  @Get('contact') @PortalRequire({ kind: 'customer', feature: 'contact' })
  async contact(@Portal() p: PortalPrincipal) { return { data: await this.selfServe.contact(p) }; }
  @Patch('contact') @PortalRequire({ kind: 'customer', feature: 'contact' })
  async updateContact(@Portal() p: PortalPrincipal, @Body() body: unknown) { return { data: await this.selfServe.updateContact(p, body) }; }
  @Get('callbacks') @PortalRequire({ kind: 'customer', feature: 'callback' })
  async myCallbacks(@Portal() p: PortalPrincipal) { return { data: await this.selfServe.myCallbacks(p) }; }
  @Post('callbacks') @PortalRequire({ kind: 'customer', feature: 'callback' })
  async requestCallback(@Portal() p: PortalPrincipal, @Body() body: unknown) { return { data: await this.selfServe.requestCallback(p, body) }; }
  @Get('chat') @PortalRequire({ kind: 'customer', feature: 'chat' })
  async chat(@Portal() p: PortalPrincipal) { return { data: await this.selfServe.chatStatus(p) }; }
  @Post('chat/session') @HttpCode(200) @PortalRequire({ kind: 'customer', feature: 'chat' })
  async chatSession(@Portal() p: PortalPrincipal) { return { data: await this.selfServe.chatStart(p) }; }

  @Get('kb/search') @PortalRequire({ feature: 'help', perms: ['kb.read'] })
  async kbSearch(@Portal() p: PortalPrincipal, @Query('q') q?: string) { return this.customer.searchKb(p.tenantId, p.locale, q); }
  @Get('kb/articles/:id') @PortalRequire({ feature: 'help', perms: ['kb.read'] })
  async kbArticle(@Portal() p: PortalPrincipal, @Param('id') id: string) { return { data: await this.customer.article(p.tenantId, p.locale, id) }; }
  @Post('answer-bot') @PortalRequire({ kind: 'customer', feature: 'assistant', perms: ['answerbot.use'] })
  async ask(@Portal() p: PortalPrincipal, @Body() body: unknown) { return { data: await this.customer.ask(p.tenantId, p.locale, body) }; }
}

