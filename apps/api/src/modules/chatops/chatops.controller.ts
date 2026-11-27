import { Body, Controller, Delete, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, RawBodyRequest, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { PermissionFlag } from '@kasuwa/shared';
import { z } from 'zod';
import { Ctx, Throttle, ThrottleGuard } from '../../core/auth/guards';
import { notFound, parse, unauthorized } from '../../core/http/problem';
import type { RequestContext } from '../../core/request-context/request-context';
import { requireFlag, TenantRoute } from '../common/foundation';
import { ChatOpsCommandService } from './chatops-commands.service';
import { ChatOpsService, PROVIDER_IDS } from './chatops.service';
import type { ProviderId } from './types';

/** Admin side (CHATOPS_MANAGE) plus the signed-in member's own chat links. */
@Controller('chatops')
@TenantRoute()
export class ChatOpsAdminController {
  constructor(private readonly svc: ChatOpsService) {}

  private g(ctx: RequestContext): RequestContext {
    requireFlag(ctx, PermissionFlag.CHATOPS_MANAGE);
    return ctx;
  }

  @Get('installs') async installs(@Ctx() ctx: RequestContext) { return { data: await this.svc.installs(this.g(ctx)) }; }
  @Get('slack/install-url') async slackUrl(@Ctx() ctx: RequestContext) { return { data: { url: this.svc.slackInstallUrl(this.g(ctx)) } }; }
  @Post('installs') async create(@Ctx() ctx: RequestContext, @Body() body: unknown) { return { data: await this.svc.createManual(this.g(ctx), body) }; }
  @Delete('installs/:id') @HttpCode(204) async revoke(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) { await this.svc.revoke(this.g(ctx), id); }
  @Get('installs/:id/routes') async routes(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) { return { data: await this.svc.routes(this.g(ctx), id) }; }
  @Put('installs/:id/routes') async setRoutes(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) { return { data: await this.svc.setRoutes(this.g(ctx), id, body) }; }
  @Post('installs/:id/test') @HttpCode(200) async test(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) { return { data: await this.svc.sendTest(this.g(ctx), id) }; }
  @Get('messages') async messages(@Ctx() ctx: RequestContext) { return { data: await this.svc.messages(this.g(ctx)) }; }

  // any member: connect their own chat account
  @Get('links') async links(@Ctx() ctx: RequestContext) { return { data: await this.svc.myLinks(ctx) }; }
  @Post('links/confirm') @HttpCode(200) async confirm(@Ctx() ctx: RequestContext, @Body() body: unknown) { return { data: await this.svc.confirmLink(ctx, parse(z.object({ code: z.string().trim().min(4).max(32) }), body).code) }; }
  @Delete('links/:id') @HttpCode(204) async unlink(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) { await this.svc.unlink(ctx, id); }
}

/**
 * Provider callbacks. They have no bearer token: the request signature is the authentication, checked against the
 * secrets of the install the workspace id maps to. Anything unsigned, stale or unknown is a 401.
 */
@Controller('chatops')
@UseGuards(ThrottleGuard)
export class ChatOpsPublicController {
  constructor(private readonly svc: ChatOpsService, private readonly commands: ChatOpsCommandService) {}

  private provider(name: string): ProviderId {
    if (!PROVIDER_IDS.includes(name as ProviderId) || (name === 'log' && process.env.NODE_ENV === 'production')) throw notFound('Unknown provider');
    return name as ProviderId;
  }

  private body(req: RawBodyRequest<Request>): string {
    return req.rawBody ? req.rawBody.toString('utf8') : '';
  }

  @Get('slack/callback') @Throttle({ name: 'chatops-oauth', capacity: 10, perMinute: 10 })
  async slackCallback(@Query('code') code?: string, @Query('state') state?: string) {
    return { data: await this.svc.slackCallback(code, state) };
  }

  @Post(':provider/commands') @HttpCode(200) @Throttle({ name: 'chatops-cmd', capacity: 60, perMinute: 120 })
  async command(@Param('provider') name: string, @Req() req: RawBodyRequest<Request>, @Headers() headers: Record<string, string | undefined>) {
    const p = this.svc.providers[this.provider(name)];
    const raw = this.body(req);
    const cmd = p.parseCommand(raw) ?? (req.body && typeof req.body === 'object' ? p.parseCommand(new URLSearchParams(req.body as Record<string, string>).toString()) : null);
    if (!cmd) throw unauthorized('Invalid request');
    const install = await this.svc.byWorkspace(p.id, cmd.externalTeamId);
    if (!install || !p.verifyRequest(headers, raw, install)) throw unauthorized('Invalid request signature');
    return p.reply(await this.commands.command(install, cmd));
  }

  @Post(':provider/interactions') @HttpCode(200) @Throttle({ name: 'chatops-act', capacity: 60, perMinute: 120 })
  async interaction(@Param('provider') name: string, @Req() req: RawBodyRequest<Request>, @Headers() headers: Record<string, string | undefined>) {
    const p = this.svc.providers[this.provider(name)];
    const raw = this.body(req);
    const act = p.parseAction(raw);
    if (!act) throw unauthorized('Invalid request');
    const install = await this.svc.byWorkspace(p.id, act.externalTeamId);
    if (!install || !p.verifyRequest(headers, raw, install)) throw unauthorized('Invalid request signature');
    const out = await this.commands.action(install, act);
    if (out.done && act.channelId && act.messageRef && p.updateMessage) {
      await p.updateMessage(install, act.channelId, act.messageRef, { title: 'Approval', text: out.text }).catch(() => undefined);
    }
    return p.reply(out.text);
  }
}
