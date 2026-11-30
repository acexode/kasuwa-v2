import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { ForbiddenException, Injectable, NotFoundException, OnApplicationBootstrap } from '@nestjs/common';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { sql } from 'drizzle-orm';
import { PermissionFlag } from '@kasuwa/shared';
import { z } from 'zod';
import { DbService, row, rows } from '../../core/db/db.service';
import { EncryptionService } from '../../core/crypto/encryption.service';
import { RequestContext, systemContext } from '../../core/request-context/request-context';
import { AiGateway } from '../ai/gateway/gateway.service';
import { ToolRegistry } from '../ai/tools/registry';

export type ExternalAuth = { type: 'none' } | { type: 'bearer'; token: string } | { type: 'header'; name: string; value: string };
export type ExternalTool = { name: string; description: string; inputSchema: Record<string, unknown> };
export type ExternalServer = { id: string; name: string; url: string; isActive: boolean; tools: ExternalTool[]; lastSyncedAt: string | null; authType: string };

type ServerRow = { id: string; name: string; url: string; auth: { enc?: string }; is_active: boolean; tools: ExternalTool[]; last_synced_at: Date | null };

const PRIVATE_V4 = [/^10\./, /^127\./, /^169\.254\./, /^172\.(1[6-9]|2\d|3[01])\./, /^192\.168\./, /^0\./];

/** Blocks loopback and private addresses so a tenant admin cannot point the server at internal services. */
export async function assertPublicUrl(raw: string, allowPrivate = process.env.MCP_CLIENT_ALLOW_PRIVATE === 'true'): Promise<URL> {
  const u = new URL(raw);
  if (!['https:', 'http:'].includes(u.protocol)) throw new Error('MCP server URL must be http(s)');
  if (allowPrivate) return u;
  if (u.protocol !== 'https:') throw new Error('MCP server URL must use https');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const addrs = isIP(host) ? [host] : (await lookup(host, { all: true })).map((a) => a.address);
  for (const a of addrs) {
    if (PRIVATE_V4.some((r) => r.test(a)) || a === '::1' || a.toLowerCase().startsWith('fc') || a.toLowerCase().startsWith('fd') || a.toLowerCase().startsWith('fe80')) throw new Error('MCP server URL resolves to a private address');
  }
  return u;
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 24) || 'srv';

/**
 * Registers external MCP servers per tenant and syncs their tools into the tool registry as `mcp_<server>_<tool>`.
 * Behind the `mcp_client_enabled` AI setting. Synced tools need approval in chat because their effects are unknown.
 */
@Injectable()
export class McpClientService implements OnApplicationBootstrap {
  constructor(
    private readonly dbs: DbService,
    private readonly registry: ToolRegistry,
    private readonly gateway: AiGateway,
    private readonly crypto: EncryptionService,
  ) {}

  private async assertEnabled(ctx: RequestContext): Promise<void> {
    if (!(await this.gateway.getSettings(ctx.tenantId)).mcpClientEnabled) throw new ForbiddenException('The MCP client feature is not enabled for this workspace');
  }

  private toServer(r: ServerRow): ExternalServer {
    return { id: r.id, name: r.name, url: r.url, isActive: r.is_active, tools: r.tools, lastSyncedAt: r.last_synced_at ? new Date(r.last_synced_at).toISOString() : null, authType: r.auth.enc ? (JSON.parse(this.crypto.decrypt(r.auth.enc)) as ExternalAuth).type : 'none' };
  }

  async list(ctx: RequestContext): Promise<ExternalServer[]> {
    return (await this.dbs.withTenantTx(ctx, (tx) => rows<ServerRow>(tx, sql`select * from mcp_external_server order by name`))).map((r) => this.toServer(r));
  }

  async add(ctx: RequestContext, input: { name: string; url: string; auth?: ExternalAuth }): Promise<ExternalServer> {
    await this.assertEnabled(ctx);
    await assertPublicUrl(input.url);
    const enc = this.crypto.encrypt(JSON.stringify(input.auth ?? { type: 'none' }));
    const r = await this.dbs.withTenantTx(ctx, (tx) =>
      row<ServerRow>(tx, sql`insert into mcp_external_server (tenant_id, name, url, auth) values (${ctx.tenantId}, ${input.name}, ${input.url}, ${JSON.stringify({ enc })}::jsonb) returning *`),
    );
    return this.toServer(r!);
  }

  async remove(ctx: RequestContext, id: string): Promise<void> {
    this.registry.unregisterPrefix(this.prefix(id));
    await this.dbs.withTenantTx(ctx, (tx) => tx.execute(sql`delete from mcp_external_server where id = ${id}`));
  }

  private prefix(serverId: string): string {
    return `mcp_${serverId.slice(0, 8)}_`;
  }

  private async connect(s: ServerRow): Promise<Client> {
    await assertPublicUrl(s.url);
    const auth = s.auth.enc ? (JSON.parse(this.crypto.decrypt(s.auth.enc)) as ExternalAuth) : ({ type: 'none' } as ExternalAuth);
    const headers: Record<string, string> = {};
    if (auth.type === 'bearer') headers.Authorization = `Bearer ${auth.token}`;
    if (auth.type === 'header') headers[auth.name] = auth.value;
    const client = new Client({ name: 'kasuwa', version: '0.1.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(s.url), { requestInit: { headers } }));
    return client;
  }

  /** Lists the remote tools, stores them, and (re)registers them in the registry for this tenant. */
  async sync(ctx: RequestContext, id: string): Promise<ExternalServer> {
    await this.assertEnabled(ctx);
    const s = await this.dbs.withTenantTx(ctx, (tx) => row<ServerRow>(tx, sql`select * from mcp_external_server where id = ${id}`));
    if (!s) throw new NotFoundException('MCP server not found');
    const client = await this.connect(s);
    try {
      const res = await client.listTools();
      const tools: ExternalTool[] = res.tools.map((t) => ({ name: t.name, description: t.description ?? '', inputSchema: t.inputSchema as Record<string, unknown> }));
      const updated = await this.dbs.withTenantTx(ctx, (tx) =>
        row<ServerRow>(tx, sql`update mcp_external_server set tools = ${JSON.stringify(tools)}::jsonb, last_synced_at = now() where id = ${id} returning *`),
      );
      this.register(ctx.tenantId, updated!);
      return this.toServer(updated!);
    } finally {
      await client.close().catch(() => undefined);
    }
  }

  private register(tenantId: string, s: ServerRow): void {
    this.registry.unregisterPrefix(this.prefix(s.id));
    if (!s.is_active) return;
    for (const t of s.tools) {
      const name = `${this.prefix(s.id)}${slug(t.name)}`;
      this.registry.upsert({
        name,
        tenantId,
        description: `[${s.name}] ${t.description}`.slice(0, 500),
        schema: z.record(z.string(), z.unknown()),
        jsonSchema: { type: 'object', ...t.inputSchema },
        kind: 'write',
        flag: PermissionFlag.AI,
        needsApproval: true,
        describe: (a) => `${s.name}: ${t.name} ${JSON.stringify(a).slice(0, 160)}`,
        execute: async (args, env) => {
          await this.assertEnabled(env.ctx);
          const fresh = await this.dbs.withTenantTx(env.ctx, (tx) => row<ServerRow>(tx, sql`select * from mcp_external_server where id = ${s.id} and is_active`));
          if (!fresh) throw new Error('MCP server is no longer available');
          const client = await this.connect(fresh);
          try {
            const r = await client.callTool({ name: t.name, arguments: args as Record<string, unknown> });
            return { isError: r.isError ?? false, content: r.content };
          } finally {
            await client.close().catch(() => undefined);
          }
        },
      });
    }
  }

  /** On boot, re-register cached tools for every tenant that has the feature on. */
  async onApplicationBootstrap(): Promise<void> {
    try {
      const tenants = await rows<{ id: string }>(this.dbs.db, sql`select id from tenant where status = 'active'`);
      for (const t of tenants) {
        const ctx = systemContext(t.id);
        if (!(await this.gateway.getSettings(t.id)).mcpClientEnabled) continue;
        const servers = await this.dbs.withTenantTx(ctx, (tx) => rows<ServerRow>(tx, sql`select * from mcp_external_server where is_active`));
        for (const s of servers) this.register(t.id, s);
      }
    } catch {
      // A database that is not migrated yet (first boot) must not stop the API from starting.
    }
  }
}
