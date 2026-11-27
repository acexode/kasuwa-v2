import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, row, rows } from '../../core/db/db.service';
import { PermissionService } from '../../core/permissions/permission.service';
import { NIL_UUID, RequestContext } from '../../core/request-context/request-context';

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
const b64url = (b: Buffer) => b.toString('base64url');

export const ACCESS_TTL_MS = 60 * 60 * 1000;
export const REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const CODE_TTL_MS = 10 * 60 * 1000;

export class OAuthError extends Error {
  constructor(
    readonly code: 'invalid_request' | 'invalid_client' | 'invalid_grant' | 'unsupported_grant_type' | 'invalid_scope',
    message: string,
  ) {
    super(message);
  }
}

type TokenRow = { id: string; kind: string; tenant_id: string; user_id: string; member_id: string | null; expires_at: Date | null; revoked: boolean; label: string | null; created_at: Date };

/**
 * Credentials for the MCP endpoint: long-lived API keys and a small OAuth 2.1 authorisation server
 * (PKCE S256 only, public clients, dynamic registration). All of it lives in global tables read through the
 * owner pool, because a bearer token is resolved before any tenant is known.
 */
@Injectable()
export class McpAuthService {
  constructor(
    private readonly dbs: DbService,
    private readonly permissions: PermissionService,
  ) {}

  // ---- API keys ------------------------------------------------------------------------------------------------

  /** Creates a key bound to the member who creates it. The raw key is returned once. */
  async createApiKey(ctx: RequestContext, label: string): Promise<{ id: string; key: string }> {
    if (!ctx.memberId) throw new Error('Only workspace members can create MCP keys');
    const key = `kmcp_${b64url(randomBytes(32))}`;
    const id = randomUUID();
    await this.dbs.ownerDb.execute(
      sql`insert into mcp_token (id, token_hash, kind, tenant_id, user_id, member_id, label) values (${id}, ${sha256(key)}, 'api_key', ${ctx.tenantId}, ${ctx.userId}, ${ctx.memberId}, ${label})`,
    );
    return { id, key };
  }

  async listApiKeys(ctx: RequestContext) {
    const r = await rows<TokenRow>(this.dbs.ownerDb, sql`select id, label, created_at, expires_at, revoked from mcp_token where tenant_id = ${ctx.tenantId} and kind = 'api_key' and member_id = ${ctx.memberId} order by created_at desc`);
    return r.map((x) => ({ id: x.id, label: x.label, createdAt: x.created_at, revoked: x.revoked }));
  }

  async revokeApiKey(ctx: RequestContext, id: string): Promise<void> {
    await this.dbs.ownerDb.execute(sql`update mcp_token set revoked = true where id = ${id} and tenant_id = ${ctx.tenantId} and member_id = ${ctx.memberId}`);
  }

  // ---- resolving a bearer token to a RequestContext ------------------------------------------------------------

  /** Returns the caller's context (member permissions, token id as actor), or null when the token is not valid. */
  async authenticate(bearer: string): Promise<{ ctx: RequestContext; tokenId: string } | null> {
    const t = await row<TokenRow>(this.dbs.ownerDb, sql`select * from mcp_token where token_hash = ${sha256(bearer)} and kind in ('api_key', 'oauth_access')`);
    if (!t || t.revoked || (t.expires_at && new Date(t.expires_at) < new Date()) || !t.member_id) return null;
    const pre: RequestContext = { tenantId: t.tenant_id, userId: t.user_id, memberId: t.member_id, programmeIds: [], roleIds: [], permissionFlags: new Set(), locale: 'en', timeZone: 'UTC', actor: { type: 'api_key', id: t.id } };
    const ctx = await this.dbs.withTenantTx(pre, async (tx) => {
      const m = await row<{ status: string }>(tx, sql`select status from tenant_member where id = ${t.member_id}`);
      if (!m || m.status !== 'active') return null;
      const g = await this.permissions.loadActorGrants(tx, t.tenant_id, 'member', t.member_id!);
      const progs = await rows<{ programme_id: string }>(tx, sql`select programme_id from programme_member where user_id = ${t.user_id}`);
      const u = await row<{ name: string; locale: string; time_zone: string }>(this.dbs.db, sql`select name, locale, time_zone from "user" where id = ${t.user_id}`);
      return { ...pre, roleIds: g.roleIds, permissionFlags: g.flags, programmeIds: g.accessAllProgrammes ? ('*' as const) : progs.map((p) => p.programme_id), locale: u?.locale ?? 'en', timeZone: u?.time_zone ?? 'UTC', userName: u?.name ?? '' };
    });
    if (!ctx) return null;
    await this.permissions.prime(ctx);
    return { ctx, tokenId: t.id };
  }

  // ---- OAuth: dynamic client registration ----------------------------------------------------------------------

  static validRedirect(uri: string): boolean {
    try {
      const u = new URL(uri);
      if (u.hash) return false;
      if (u.protocol === 'https:') return true;
      if (u.protocol === 'http:') return ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
      return !['javascript:', 'data:', 'file:', 'vbscript:'].includes(u.protocol); // custom schemes for native apps
    } catch {
      return false;
    }
  }

  async registerClient(meta: { client_name?: string; redirect_uris?: string[] }) {
    const uris = meta.redirect_uris ?? [];
    if (!uris.length || !uris.every(McpAuthService.validRedirect)) throw new OAuthError('invalid_request', 'redirect_uris must be a non-empty list of valid redirect URIs');
    const clientId = `kc_${b64url(randomBytes(16))}`;
    await this.dbs.ownerDb.execute(sql`insert into mcp_oauth_client (client_id, client_name, redirect_uris) values (${clientId}, ${(meta.client_name ?? 'MCP client').slice(0, 100)}, ${`{${uris.map((u) => `"${u.replace(/(["\\])/g, '\\$1')}"`).join(',')}}`}::text[])`);
    return { client_id: clientId, client_name: meta.client_name ?? 'MCP client', redirect_uris: uris, token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] };
  }

  async getClient(clientId: string) {
    return row<{ client_id: string; client_name: string; redirect_uris: string[] }>(this.dbs.ownerDb, sql`select client_id, client_name, redirect_uris from mcp_oauth_client where client_id = ${clientId}`);
  }

  // ---- OAuth: authorization (called after the user approved in the web app) -------------------------------------

  /** Issues a one-time code for the signed-in member. The caller (an authenticated route) has verified identity. */
  async approve(ctx: RequestContext, p: { clientId: string; redirectUri: string; codeChallenge: string; codeChallengeMethod?: string; scope?: string }): Promise<string> {
    if (p.codeChallengeMethod && p.codeChallengeMethod !== 'S256') throw new OAuthError('invalid_request', 'Only PKCE S256 is supported');
    if (!/^[A-Za-z0-9_-]{43,128}$/.test(p.codeChallenge)) throw new OAuthError('invalid_request', 'Missing or malformed code_challenge');
    const client = await this.getClient(p.clientId);
    if (!client) throw new OAuthError('invalid_client', 'Unknown client');
    if (!client.redirect_uris.includes(p.redirectUri)) throw new OAuthError('invalid_request', 'redirect_uri does not match the registered URIs');
    if (!ctx.memberId) throw new OAuthError('invalid_request', 'Only workspace members can authorise MCP clients');
    const code = b64url(randomBytes(32));
    await this.dbs.ownerDb.execute(
      sql`insert into mcp_oauth_code (code_hash, client_id, tenant_id, user_id, member_id, redirect_uri, code_challenge, scope, expires_at)
          values (${sha256(code)}, ${p.clientId}, ${ctx.tenantId}, ${ctx.userId}, ${ctx.memberId}, ${p.redirectUri}, ${p.codeChallenge}, ${p.scope ?? null}, ${new Date(Date.now() + CODE_TTL_MS).toISOString()})`,
    );
    return code;
  }

  // ---- OAuth: token endpoint -----------------------------------------------------------------------------------

  private async issue(tenantId: string, userId: string, memberId: string | null, clientId: string) {
    const access = `kat_${b64url(randomBytes(32))}`;
    const refresh = `krt_${b64url(randomBytes(32))}`;
    await this.dbs.ownerDb.execute(
      sql`insert into mcp_token (token_hash, kind, tenant_id, user_id, member_id, client_id, expires_at) values
          (${sha256(access)}, 'oauth_access', ${tenantId}, ${userId}, ${memberId}, ${clientId}, ${new Date(Date.now() + ACCESS_TOKEN_MS()).toISOString()}),
          (${sha256(refresh)}, 'oauth_refresh', ${tenantId}, ${userId}, ${memberId}, ${clientId}, ${new Date(Date.now() + REFRESH_TTL_MS).toISOString()})`,
    );
    return { access_token: access, token_type: 'Bearer', expires_in: Math.floor(ACCESS_TOKEN_MS() / 1000), refresh_token: refresh };
  }

  async token(p: Record<string, string | undefined>) {
    const clientId = p.client_id;
    if (!clientId || !(await this.getClient(clientId))) throw new OAuthError('invalid_client', 'Unknown client');
    if (p.grant_type === 'authorization_code') {
      if (!p.code || !p.code_verifier || !p.redirect_uri) throw new OAuthError('invalid_request', 'code, code_verifier and redirect_uri are required');
      // Single use: mark used atomically, then verify.
      const c = await row<{ client_id: string; tenant_id: string; user_id: string; member_id: string | null; redirect_uri: string; code_challenge: string; expires_at: Date }>(
        this.dbs.ownerDb,
        sql`update mcp_oauth_code set used = true where code_hash = ${sha256(p.code)} and used = false returning client_id, tenant_id, user_id, member_id, redirect_uri, code_challenge, expires_at`,
      );
      if (!c || c.client_id !== clientId || c.redirect_uri !== p.redirect_uri || new Date(c.expires_at) < new Date()) throw new OAuthError('invalid_grant', 'Invalid or expired code');
      const expected = b64url(createHash('sha256').update(p.code_verifier).digest());
      if (expected !== c.code_challenge) throw new OAuthError('invalid_grant', 'PKCE verification failed');
      return this.issue(c.tenant_id, c.user_id, c.member_id, clientId);
    }
    if (p.grant_type === 'refresh_token') {
      if (!p.refresh_token) throw new OAuthError('invalid_request', 'refresh_token is required');
      // Rotation: the old refresh token is revoked as it is used.
      const t = await row<TokenRow & { client_id: string }>(
        this.dbs.ownerDb,
        sql`update mcp_token set revoked = true where token_hash = ${sha256(p.refresh_token)} and kind = 'oauth_refresh' and revoked = false and client_id = ${clientId} and expires_at > now() returning *`,
      );
      if (!t) throw new OAuthError('invalid_grant', 'Invalid or expired refresh token');
      return this.issue(t.tenant_id, t.user_id, t.member_id, clientId);
    }
    throw new OAuthError('unsupported_grant_type', 'Use authorization_code or refresh_token');
  }

  /** Revokes every token a client holds for a member (used by "disconnect"). */
  async revokeClient(ctx: RequestContext, clientId: string) {
    await this.dbs.ownerDb.execute(sql`update mcp_token set revoked = true where tenant_id = ${ctx.tenantId} and member_id = ${ctx.memberId} and client_id = ${clientId}`);
  }
}

/** Overridable in tests (short-lived tokens). */
let accessMs = ACCESS_TTL_MS;
export const ACCESS_TOKEN_MS = (): number => accessMs;
export function setAccessTokenTtlForTests(ms: number): void {
  accessMs = ms;
}
void NIL_UUID;
