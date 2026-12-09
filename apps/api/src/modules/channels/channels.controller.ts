import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Redirect } from '@nestjs/common';
import { ApiExcludeEndpoint, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Ctx, TenantRoute } from '../../core/auth/guards';
import { parse, unprocessable } from '../../core/http/problem';
import { PermissionService } from '../../core/permissions/permission.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { ChannelAccountsService } from './accounts.service';
import { META_KINDS, MetaOAuthService, type MetaKind } from './meta-oauth.service';
import { ChannelSendService } from './send.service';
import { CHANNEL_KINDS, type ChannelKind } from './spi';

const kind = z.enum(CHANNEL_KINDS as [ChannelKind, ...ChannelKind[]]);

const SendBody = z.object({
  channel: kind,
  purpose: z.enum(['marketing', 'transactional', 'service']).default('service'),
  to: z.string().optional(), personId: z.string().uuid().optional(), conversationId: z.string().uuid().optional(),
  text: z.string().max(4096).optional(),
  template: z.object({ name: z.string().min(1), language: z.string().optional(), variables: z.array(z.string()).default([]) }).optional(),
  channelAccountId: z.string().uuid().optional(), idempotencyKey: z.string().max(100).optional(), tag: z.string().max(100).optional(),
});

const EstimateBody = z.object({
  channel: kind, recipients: z.array(z.string()).max(100_000).optional(), countries: z.record(z.string(), z.number().int().min(0)).optional(), text: z.string().optional(),
  template: z.object({ name: z.string(), language: z.string().optional() }).optional(), category: z.enum(['MARKETING', 'UTILITY', 'AUTHENTICATION', 'SERVICE']).optional(),
});

/** "Continue with Facebook" for WhatsApp, Messenger and Instagram. The callback is public (Meta redirects the browser); everything else is a tenant route. */
@ApiTags('channels')
@Controller('channels/meta/oauth')
export class MetaOAuthController {
  constructor(private readonly meta: MetaOAuthService) {}

  @Get('status')
  @TenantRoute()
  status() {
    return { data: this.meta.status() };
  }

  @Get('start')
  @TenantRoute()
  start(@Ctx() ctx: RequestContext, @Query('kind') k = 'WHATSAPP') {
    const kindParam = parse(z.enum(Object.keys(META_KINDS) as [MetaKind, ...MetaKind[]]), k, 'kind');
    return { data: this.meta.start(ctx, kindParam) };
  }

  @Get('callback')
  @ApiExcludeEndpoint()
  @Redirect()
  async callback(@Query() q: { code?: string; state?: string; error?: string; error_description?: string }) {
    return { url: await this.meta.callback(q), statusCode: 302 };
  }

  @Get('sessions/:id')
  @TenantRoute()
  async session(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return { data: await this.meta.session(ctx, id) };
  }

  @Post('sessions/:id/connect')
  @TenantRoute()
  async connect(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return { data: await this.meta.connect(ctx, id, body) };
  }
}

@ApiTags('channels')
@Controller('channels')
export class ChannelsController {
  constructor(private readonly accounts: ChannelAccountsService, private readonly send: ChannelSendService, private readonly perms: PermissionService) {}

  @Get('providers')
  @TenantRoute()
  providers(@Query('kind') k?: string) {
    return { data: this.accounts.drivers.providers(k ? kind.parse(k) : undefined).map((p) => ({ ...p, capabilities: this.accounts.drivers.require(p.kind, p.provider).capabilities })) };
  }

  @Get('overview')
  @TenantRoute()
  async overview(@Ctx() ctx: RequestContext) {
    return { data: await this.accounts.overview(ctx) };
  }

  @Get('summary')
  @TenantRoute()
  async summary(@Ctx() ctx: RequestContext) {
    return { data: await this.accounts.summary(ctx) };
  }

  @Get('accounts')
  @TenantRoute()
  async list(@Ctx() ctx: RequestContext, @Query('kind') k?: string) {
    return { data: await this.accounts.list(ctx, { kind: k }) };
  }

  @Post('accounts')
  @TenantRoute()
  async create(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    return { data: await this.accounts.create(ctx, body) };
  }

  @Get('accounts/:id')
  @TenantRoute()
  async get(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return { data: await this.accounts.get(ctx, id) };
  }

  @Patch('accounts/:id')
  @TenantRoute()
  async update(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() body: unknown) {
    return { data: await this.accounts.update(ctx, id, body) };
  }

  @Delete('accounts/:id')
  @HttpCode(204)
  @TenantRoute()
  async remove(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    await this.accounts.remove(ctx, id);
  }

  @Post('accounts/:id/sync-templates')
  @TenantRoute()
  async sync(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return { data: await this.accounts.syncTemplates(ctx, id) };
  }

  /** Submits one template to Meta for approval. */
  @Post('templates/:id/submit')
  @HttpCode(200)
  @TenantRoute()
  async submitTemplate(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return { data: await this.accounts.submitTemplate(ctx, id) };
  }

  @Post('templates/standard')
  @HttpCode(200)
  @TenantRoute()
  async addStandard(@Ctx() ctx: RequestContext) {
    await this.accounts.addStandardTemplates(ctx);
    return { data: { ok: true } };
  }

  /** Submits the unsubmitted languages of a standard template (invoice_reminder, notification) on every active WhatsApp number. */
  @Post('templates/submit-standard')
  @HttpCode(200)
  @TenantRoute()
  async submitStandard(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    const { name } = parse(z.object({ name: z.enum(['invoice_reminder', 'notification']) }), body);
    return { data: await this.accounts.submitStandard(ctx, name) };
  }

  @Get('templates')
  @TenantRoute()
  async templates(@Ctx() ctx: RequestContext, @Query('channel') channel?: string, @Query('status') status?: string, @Query('accountId') accountId?: string) {
    return { data: await this.accounts.listTemplates(ctx, { channel, status, accountId }) };
  }

  @Post('estimate')
  @TenantRoute()
  async estimate(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    return { data: await this.send.estimate(ctx, parse(EstimateBody, body)) };
  }

  /** Programmatic send (also what other modules use through CHANNEL_SEND_PORT). Blocked sends are 422 with the reason. */
  @Post('send')
  @TenantRoute()
  async sendMessage(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    await this.perms.assertObject(ctx, 'chatMessage', 'create');
    const r = await this.send.send(ctx, parse(SendBody, body));
    if (r.status === 'BLOCKED') throw unprocessable(r.detail, [{ field: r.reason, message: r.detail }]);
    return { data: r };
  }
}
