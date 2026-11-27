import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, Param, Post } from '@nestjs/common';
import { PermissionFlag } from '@kasuwa/shared';
import { z } from 'zod';
import { getRequestContext } from '../../core/request-context/request-context';
import { tenantRoute } from '../usage/route';
import { McpAuthService, OAuthError } from './mcp-auth.service';
import { McpClientService } from './mcp-client.service';

function need(flag: string) {
  const ctx = getRequestContext();
  if (!ctx.permissionFlags.has(flag)) throw new ForbiddenException(`${flag} permission required`);
  return ctx;
}

@tenantRoute()
@Controller('mcp')
export class McpAdminController {
  constructor(
    private readonly auth: McpAuthService,
    private readonly client: McpClientService,
  ) {}

  // ---- server credentials (this workspace as an MCP server) -----------------------------------------------------

  @Get('api-keys')
  async keys() {
    return { data: await this.auth.listApiKeys(need(PermissionFlag.AI)) };
  }

  @Post('api-keys')
  async createKey(@Body() body: unknown) {
    const ctx = need(PermissionFlag.AI);
    const b = z.object({ label: z.string().min(1).max(80) }).parse(body);
    return { data: await this.auth.createApiKey(ctx, b.label) };
  }

  @Delete('api-keys/:id')
  async revoke(@Param('id') id: string) {
    await this.auth.revokeApiKey(need(PermissionFlag.AI), id);
    return { data: { ok: true } };
  }

  /** Called by the web consent page after the signed-in user clicks Allow. Returns where to send the browser. */
  @Post('oauth/approve')
  async approve(@Body() body: unknown) {
    const ctx = need(PermissionFlag.AI);
    const b = z.object({ clientId: z.string(), redirectUri: z.string().url(), codeChallenge: z.string(), state: z.string().optional(), scope: z.string().optional(), deny: z.boolean().optional() }).parse(body);
    const url = new URL(b.redirectUri);
    if (b.state) url.searchParams.set('state', b.state);
    if (b.deny) {
      url.searchParams.set('error', 'access_denied');
      return { data: { redirectUrl: url.toString() } };
    }
    try {
      const code = await this.auth.approve(ctx, { clientId: b.clientId, redirectUri: b.redirectUri, codeChallenge: b.codeChallenge, codeChallengeMethod: 'S256', scope: b.scope });
      url.searchParams.set('code', code);
      return { data: { redirectUrl: url.toString() } };
    } catch (e) {
      if (e instanceof OAuthError) throw new BadRequestException(e.message);
      throw e;
    }
  }

  // ---- external servers (this workspace as an MCP client) -------------------------------------------------------

  @Get('servers')
  async servers() {
    return { data: await this.client.list(need(PermissionFlag.AI_SETTINGS)) };
  }

  @Post('servers')
  async addServer(@Body() body: unknown) {
    const ctx = need(PermissionFlag.AI_SETTINGS);
    const b = z
      .object({
        name: z.string().min(1).max(60),
        url: z.string().url(),
        auth: z.discriminatedUnion('type', [z.object({ type: z.literal('none') }), z.object({ type: z.literal('bearer'), token: z.string().min(1) }), z.object({ type: z.literal('header'), name: z.string().min(1), value: z.string().min(1) })]).optional(),
      })
      .parse(body);
    try {
      return { data: await this.client.add(ctx, b) };
    } catch (e) {
      if (e instanceof ForbiddenException) throw e;
      throw new BadRequestException(e instanceof Error ? e.message : 'Invalid server');
    }
  }

  @Post('servers/:id/sync')
  async sync(@Param('id') id: string) {
    return { data: await this.client.sync(need(PermissionFlag.AI_SETTINGS), id) };
  }

  @Delete('servers/:id')
  async removeServer(@Param('id') id: string) {
    await this.client.remove(need(PermissionFlag.AI_SETTINGS), id);
    return { data: { ok: true } };
  }
}
