import { Body, Controller, Delete, Get, Inject, Optional, Param, Patch, Post, Query, Redirect, UseFilters } from '@nestjs/common';
import { WEB_URL } from '../mail-common/tokens';
import { ApiExcludeEndpoint, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { PermissionFlag } from '@kasuwa/shared';
import { Ctx, TenantRoute } from '../../core/auth/guards';
import { notFound, parse } from '../../core/http/problem';
import { PermissionService } from '../../core/permissions/permission.service';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { MailErrorFilter } from '../mail-common/error-filter';
import { ChannelsService } from '../messaging/channels.service';
import { PushService } from '../messaging/push.service';
import { SyncService } from '../messaging/sync/sync.service';
import { AccountsService } from './accounts.service';

const imapParams = z.object({
  imap: z.object({ host: z.string().min(1), port: z.number().int(), secure: z.boolean(), user: z.string().min(1), pass: z.string().min(1), allowSelfSigned: z.boolean().optional() }),
  smtp: z.object({ host: z.string().min(1), port: z.number().int(), secure: z.boolean(), user: z.string().min(1), pass: z.string().min(1), allowSelfSigned: z.boolean().optional() }),
  caldav: z.object({ url: z.string().url(), user: z.string(), pass: z.string() }).optional(),
});
const connectBody = z.object({ params: imapParams, scope: z.enum(['user', 'tenant']).default('user'), aliases: z.array(z.string().email()).optional() });
const channelPatch = z.object({
  visibility: z.enum(['metadata', 'subject', 'share_everything']), contactAutoCreation: z.enum(['sent_and_received', 'sent', 'none']), excludeNonProfessional: z.boolean(),
  excludeGroups: z.boolean(), excludeBulk: z.boolean(), folderPolicy: z.enum(['all', 'selected']), writebackEnabled: z.boolean(), isSyncEnabled: z.boolean(),
}).partial();

@ApiTags('connected-accounts')
@Controller()
@UseFilters(MailErrorFilter)
export class ConnectedAccountsController {
  constructor(
    private readonly accounts: AccountsService,
    private readonly channels: ChannelsService,
    private readonly sync: SyncService,
    private readonly push: PushService,
    private readonly permissions: PermissionService,
    @Optional() @Inject(WEB_URL) private readonly webBase: string = process.env.WEB_URL ?? 'http://localhost:3100',
  ) {}

  @Get('connected-accounts')
  @TenantRoute()
  async list(@Ctx() ctx: RequestContext) {
    return { data: await this.accounts.list(ctx) };
  }

  @Delete('connected-accounts/:id')
  @TenantRoute()
  async remove(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    if (!(await this.accounts.remove(ctx, id))) throw notFound('Account not found');
    return { data: { id } };
  }

  @Post('connected-accounts/imap/test')
  @TenantRoute()
  async testImap(@Body() body: unknown) {
    return { data: await this.accounts.testImap(parse(imapParams, (body as { params?: unknown })?.params ?? body)) };
  }

  @Post('connected-accounts/imap')
  @TenantRoute()
  async connectImap(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    const b = parse(connectBody, body);
    if (b.scope === 'tenant') this.permissions.assertFlag(ctx, PermissionFlag.CONNECTED_ACCOUNTS);
    return { data: await this.accounts.connectImap(ctx, b.params, { scope: b.scope, aliases: b.aliases }) };
  }

  @Get('connected-accounts/oauth/:provider/start')
  @TenantRoute()
  start(@Ctx() ctx: RequestContext, @Param('provider') provider: string, @Query('capabilities') caps = 'mail', @Query('scope') scope = 'user', @Query('loginHint') hint?: string) {
    const p = parse(z.enum(['google', 'microsoft']), provider, 'provider');
    const capabilities = parse(z.array(z.enum(['mail', 'calendar'])).min(1), caps.split(','), 'capabilities');
    const s = parse(z.enum(['user', 'tenant']), scope, 'scope');
    if (s === 'tenant') this.permissions.assertFlag(ctx, PermissionFlag.CONNECTED_ACCOUNTS);
    return { data: this.accounts.startOAuth(ctx, p, capabilities, s, hint) };
  }

  /** Provider redirect target. Public: the signed `state` carries tenant and member. */
  @Get('connected-accounts/oauth/:provider/callback')
  @ApiExcludeEndpoint()
  @Redirect()
  async callback(@Param('provider') _provider: string, @Query('code') code?: string, @Query('state') state?: string, @Query('error') error?: string) {
    const fail = (msg: string) => ({ url: `${this.webBase}/settings/accounts?error=${encodeURIComponent(msg)}`, statusCode: 302 });
    if (error || !code || !state) return fail(error ?? 'oauth_cancelled');
    try {
      const acct = await this.accounts.completeOAuth((tenantId, memberId) => ({ ...systemContext(tenantId), memberId, userId: memberId ?? systemContext(tenantId).userId }), code, state);
      return { url: `${this.webBase}/settings/accounts?connected=${acct.id}`, statusCode: 302 };
    } catch (e) {
      return fail((e as Error).message);
    }
  }

  @Patch('connected-accounts/:id/aliases')
  @TenantRoute()
  async aliases(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() body: unknown) {
    await this.accounts.setAliases(ctx, id, parse(z.object({ aliases: z.array(z.string().email()) }), body).aliases);
    return { data: { id } };
  }

  @Get('message-channels')
  @TenantRoute()
  async channelList(@Ctx() ctx: RequestContext) {
    return { data: await this.channels.list(ctx) };
  }

  @Patch('message-channels/:id')
  @TenantRoute()
  async channelUpdate(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() body: unknown) {
    return { data: await this.channels.update(ctx, id, parse(channelPatch, body)) };
  }

  @Get('message-channels/:id/folders')
  @TenantRoute()
  async folders(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return { data: await this.channels.folders(ctx, id) };
  }

  @Patch('message-channels/:id/folders/:folderId')
  @TenantRoute()
  async folder(@Ctx() ctx: RequestContext, @Param('id') id: string, @Param('folderId') folderId: string, @Body() body: unknown) {
    await this.channels.setFolderSynced(ctx, id, folderId, parse(z.object({ isSynced: z.boolean() }), body).isSynced);
    return { data: { id: folderId } };
  }

  @Post('message-channels/:id/sync')
  @TenantRoute()
  async syncNow(@Ctx() ctx: RequestContext, @Param('id') id: string, @Query('full') full?: string) {
    await this.channels.folders(ctx, id); // ownership check
    if (full === 'true') await this.sync.requestFullResync(ctx, id);
    return { data: await this.sync.syncChannel(ctx, id) };
  }

  @Post('message-channels/:id/push')
  @TenantRoute()
  async subscribe(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    await this.channels.folders(ctx, id);
    return { data: await this.push.subscribe(ctx, id) };
  }
}
