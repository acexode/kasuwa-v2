import { Body, Controller, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { PermissionFlag } from '@kasuwa/shared';
import { Ctx } from '../../core/auth/guards';
import { forbidden } from '../../core/http/problem';
import type { RequestContext } from '../../core/request-context/request-context';
import { requireFlag, TenantRoute } from '../common/foundation';
import { Portal, PortalRequire, PortalRoute, type PortalPrincipal } from '../portal/portal-auth';
import { PortalAuthService } from '../portal/portal-auth.service';
import { CommunityService, portalActor } from './community.service';

const num = (v?: string): number | undefined => (v === undefined || v === '' ? undefined : Number(v));

/** Anonymous read access: only categories marked public, through the portal's own address. */
@Controller('portal/public/:tenant/:portal/community')
export class CommunityPublicController {
  constructor(private readonly svc: CommunityService, private readonly auth: PortalAuthService) {}

  @Get('categories') async categories(@Param('tenant') t: string, @Param('portal') p: string) {
    const portal = await this.auth.resolve(t, p);
    if (portal.features.community === false) throw forbidden('This feature is turned off for this portal');
    return { data: await this.svc.categories(portal.tenantId, portal.portalId, true) };
  }
  @Get('topics') async topics(@Param('tenant') t: string, @Param('portal') p: string, @Query('categoryId') categoryId?: string, @Query('q') q?: string, @Query('limit') limit?: string, @Query('offset') offset?: string) {
    const portal = await this.auth.resolve(t, p);
    if (portal.features.community === false) throw forbidden('This feature is turned off for this portal');
    return { data: await this.svc.topics(portal.tenantId, portal.portalId, true, { categoryId, q, limit: num(limit), offset: num(offset) }) };
  }
  @Get('topics/:id') async topic(@Param('tenant') t: string, @Param('portal') p: string, @Param('id', ParseUUIDPipe) id: string) {
    const portal = await this.auth.resolve(t, p);
    if (portal.features.community === false) throw forbidden('This feature is turned off for this portal');
    return { data: await this.svc.topic(portal.tenantId, portal.portalId, true, id) };
  }
}

/** Forums for signed-in portal users of any kind (customers and partners). */
@Controller('portal/community')
@PortalRoute()
export class CommunityPortalController {
  constructor(private readonly svc: CommunityService) {}

  @Get('categories') @PortalRequire({ feature: 'community', perms: ['community.read'] })
  async categories(@Portal() p: PortalPrincipal) { return { data: await this.svc.categories(p.tenantId, p.portalId, false) }; }
  @Get('topics') @PortalRequire({ feature: 'community', perms: ['community.read'] })
  async topics(@Portal() p: PortalPrincipal, @Query('categoryId') categoryId?: string, @Query('q') q?: string, @Query('limit') limit?: string, @Query('offset') offset?: string) {
    return { data: await this.svc.topics(p.tenantId, p.portalId, false, { categoryId, q, limit: num(limit), offset: num(offset) }, p.portalUserId) };
  }
  @Get('topics/:id') @PortalRequire({ feature: 'community', perms: ['community.read'] })
  async topic(@Portal() p: PortalPrincipal, @Param('id', ParseUUIDPipe) id: string) { return { data: await this.svc.topic(p.tenantId, p.portalId, false, id, p.portalUserId) }; }
  @Post('topics') @PortalRequire({ feature: 'community', perms: ['community.post'] })
  async create(@Portal() p: PortalPrincipal, @Body() body: unknown) { return { data: await this.svc.createTopic(p, body) }; }
  @Post('topics/:id/replies') @PortalRequire({ feature: 'community', perms: ['community.post'] })
  async reply(@Portal() p: PortalPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) { return { data: await this.svc.replyAsPortal(p, id, body) }; }
  @Post('topics/:id/vote') @HttpCode(200) @PortalRequire({ feature: 'community', perms: ['community.post'] })
  async voteTopic(@Portal() p: PortalPrincipal, @Param('id', ParseUUIDPipe) id: string) {
    return { data: await this.svc.vote(p.tenantId, portalActor(p), { type: 'topic', id }, { portalId: p.portalId, portalUserId: p.portalUserId }) };
  }
  @Post('replies/:id/vote') @HttpCode(200) @PortalRequire({ feature: 'community', perms: ['community.post'] })
  async voteReply(@Portal() p: PortalPrincipal, @Param('id', ParseUUIDPipe) id: string) {
    return { data: await this.svc.vote(p.tenantId, portalActor(p), { type: 'reply', id }, { portalId: p.portalId, portalUserId: p.portalUserId }) };
  }
  @Post('topics/:id/flag') @HttpCode(200) @PortalRequire({ feature: 'community', perms: ['community.post'] })
  async flagTopic(@Portal() p: PortalPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) { return { data: await this.svc.flag(p, { type: 'topic', id }, body) }; }
  @Post('replies/:id/flag') @HttpCode(200) @PortalRequire({ feature: 'community', perms: ['community.post'] })
  async flagReply(@Portal() p: PortalPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) { return { data: await this.svc.flag(p, { type: 'reply', id }, body) }; }
  @Post('replies/:id/best') @HttpCode(200) @PortalRequire({ feature: 'community', perms: ['community.post'] })
  async best(@Portal() p: PortalPrincipal, @Param('id', ParseUUIDPipe) id: string) { return { data: await this.svc.markBest(p.tenantId, id, { portalUserId: p.portalUserId }) }; }
}

/** Moderation for staff (COMMUNITY_MODERATE). Categories, topics and replies are also standard objects (records API). */
@Controller('community')
@TenantRoute()
export class CommunityAdminController {
  constructor(private readonly svc: CommunityService) {}

  private g(ctx: RequestContext): RequestContext {
    requireFlag(ctx, PermissionFlag.COMMUNITY_MODERATE);
    return ctx;
  }

  @Get('moderation-queue') async queue(@Ctx() ctx: RequestContext) { return { data: await this.svc.queue(this.g(ctx)) }; }
  @Post('topics/:id/escalate') @HttpCode(200) async escalate(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) { return { data: await this.svc.escalate(this.g(ctx), id) }; }
  @Post('topics/:id/replies') async staffReply(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) { return { data: await this.svc.replyAsStaff(this.g(ctx), id, body) }; }
  @Post('topics/:id/:action') @HttpCode(200) async topicAction(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Param('action') action: string) {
    const allowed = ['approve', 'hide', 'pin', 'unpin', 'close', 'reopen', 'dismiss_flags'] as const;
    const a = allowed.find((x) => x === action.replace('-', '_'));
    if (!a) throw new NotFoundException();
    return { data: await this.svc.moderateTopic(this.g(ctx), id, a) };
  }
  @Post('replies/:id/best') @HttpCode(200) async best(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) { return { data: await this.svc.markBest(this.g(ctx).tenantId, id, { staff: true }) }; }
  @Post('replies/:id/:action') @HttpCode(200) async replyAction(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Param('action') action: string) {
    const allowed = ['approve', 'hide', 'dismiss_flags'] as const;
    const a = allowed.find((x) => x === action.replace('-', '_'));
    if (!a) throw new NotFoundException();
    return { data: await this.svc.moderateReply(this.g(ctx), id, a) };
  }
}

