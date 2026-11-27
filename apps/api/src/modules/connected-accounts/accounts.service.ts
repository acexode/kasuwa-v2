import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, row, rows } from '../../core/db/db.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { SECRET_BOX, type SecretBox } from '../mail-common/secret-box';
import { pgTextArray } from '../mail-common/sql';
import { ImapDriver, type ImapSmtpParams } from '../messaging/sync/imap.driver';
import { AuthError } from '../messaging/sync/driver';
import { OAuthService, type Capability, type OAuthProvider, type OAuthTokens } from './oauth';

export const OAUTH_SERVICE = Symbol('OAUTH_SERVICE');

export type Provider = OAuthProvider | 'imap_smtp_caldav' | 'inbound';

export type AccountRow = {
  id: string;
  tenant_id: string;
  owner_member_id: string | null;
  provider: Provider;
  handle: string;
  display_name: string | null;
  aliases: string[];
  scopes: string[];
  token_expires_at: Date | string | null;
  auth_failed_at: Date | string | null;
  access_token_enc: string | null;
  refresh_token_enc: string | null;
  connection_params_enc: string | null;
};

/** Public projection: secrets never leave the service. */
export type AccountView = Pick<AccountRow, 'id' | 'owner_member_id' | 'provider' | 'handle' | 'display_name' | 'aliases' | 'scopes' | 'auth_failed_at'> & { scope: 'user' | 'tenant' };

const view = (a: AccountRow): AccountView => ({
  id: a.id, owner_member_id: a.owner_member_id, provider: a.provider, handle: a.handle, display_name: a.display_name,
  aliases: a.aliases, scopes: a.scopes, auth_failed_at: a.auth_failed_at, scope: a.owner_member_id ? 'user' : 'tenant',
});

@Injectable()
export class AccountsService {
  constructor(
    private readonly db: DbService,
    @Inject(SECRET_BOX) private readonly box: SecretBox,
    @Inject(OAUTH_SERVICE) private readonly oauth: OAuthService,
  ) {}

  /** Members see their own accounts plus tenant-scoped ones. */
  async list(ctx: RequestContext): Promise<AccountView[]> {
    return this.db.withTenantTx(ctx, async (tx) => {
      const r = await rows<AccountRow>(tx, sql`select * from connected_account where tenant_id = ${ctx.tenantId} and (owner_member_id is null or owner_member_id = ${ctx.memberId}) order by created_at`);
      return r.map(view);
    });
  }

  async get(ctx: RequestContext, id: string): Promise<AccountRow | undefined> {
    return this.db.withTenantTx(ctx, (tx) =>
      row<AccountRow>(tx, sql`select * from connected_account where id = ${id} and tenant_id = ${ctx.tenantId} and (owner_member_id is null or owner_member_id = ${ctx.memberId})`),
    );
  }

  async remove(ctx: RequestContext, id: string): Promise<boolean> {
    return this.db.withTenantTx(ctx, async (tx) => {
      const r = await tx.execute(sql`delete from connected_account where id = ${id} and tenant_id = ${ctx.tenantId} and (owner_member_id = ${ctx.memberId} or (owner_member_id is null))`);
      return (r.rowCount ?? 0) > 0;
    });
  }

  /** Creates the account row and the default channels for the requested capabilities. */
  private async upsert(
    ctx: RequestContext,
    input: { provider: Provider; handle: string; name: string | null; scope: 'user' | 'tenant'; capabilities: Capability[]; tokens?: OAuthTokens; params?: string; aliases?: string[]; channelType?: 'email' | 'shared_inbox' },
  ): Promise<AccountView> {
    const owner = input.scope === 'user' ? ctx.memberId : null;
    return this.db.withTenantTx(ctx, async (tx) => {
      const handle = input.handle.toLowerCase();
      const existing = await row<{ id: string }>(
        tx,
        sql`select id from connected_account where tenant_id = ${ctx.tenantId} and provider = ${input.provider} and lower(handle) = ${handle} and owner_member_id is not distinct from ${owner}`,
      );
      const enc = input.tokens ? this.box.encrypt(input.tokens.accessToken) : null;
      const rEnc = input.tokens?.refreshToken ? this.box.encrypt(input.tokens.refreshToken) : null;
      let id = existing?.id;
      if (id) {
        await tx.execute(
          sql`update connected_account set display_name = coalesce(${input.name}, display_name), scopes = ${pgTextArray(input.tokens?.scopes ?? [])},
              access_token_enc = coalesce(${enc}, access_token_enc), refresh_token_enc = coalesce(${rEnc}, refresh_token_enc),
              token_expires_at = coalesce(${input.tokens?.expiresAt.toISOString() ?? null}::timestamptz, token_expires_at),
              connection_params_enc = coalesce(${input.params ?? null}, connection_params_enc), auth_failed_at = null, updated_at = now()
              where id = ${id}`,
        );
      } else {
        const created = await row<{ id: string }>(
          tx,
          sql`insert into connected_account (tenant_id, owner_member_id, provider, handle, display_name, aliases, scopes, access_token_enc, refresh_token_enc, token_expires_at, connection_params_enc)
              values (${ctx.tenantId}, ${owner}, ${input.provider}, ${handle}, ${input.name}, ${pgTextArray(input.aliases ?? [])}, ${pgTextArray(input.tokens?.scopes ?? [])},
                      ${enc}, ${rEnc}, ${input.tokens?.expiresAt.toISOString() ?? null}::timestamptz, ${input.params ?? null}) returning id`,
        );
        id = created!.id;
      }
      if (input.capabilities.includes('mail')) {
        await tx.execute(
          sql`insert into message_channel (tenant_id, connected_account_id, handle, type) values (${ctx.tenantId}, ${id}, ${handle}, ${input.channelType ?? 'email'})
              on conflict (tenant_id, connected_account_id, handle) do nothing`,
        );
      }
      if (input.capabilities.includes('calendar')) {
        await tx.execute(sql`insert into calendar_channel (tenant_id, connected_account_id, handle) values (${ctx.tenantId}, ${id}, ${handle}) on conflict (connected_account_id, handle) do nothing`);
      }
      const a = await row<AccountRow>(tx, sql`select * from connected_account where id = ${id}`);
      return view(a!);
    });
  }

  startOAuth(ctx: RequestContext, provider: OAuthProvider, capabilities: Capability[], scope: 'user' | 'tenant', loginHint?: string): { url: string } {
    const state = this.oauth.signState({ tenantId: ctx.tenantId, memberId: ctx.memberId, provider, capabilities, scope });
    return { url: this.oauth.authorizeUrl(provider, capabilities, state, loginHint) };
  }

  /** Callback: the signed state carries the tenant and member, so this endpoint needs no session. */
  async completeOAuth(ctxFor: (tenantId: string, memberId: string | null) => RequestContext, code: string, state: string): Promise<AccountView> {
    const s = this.oauth.verifyState(state);
    const tokens = await this.oauth.exchangeCode(s.provider, code);
    return this.upsert(ctxFor(s.tenantId, s.memberId), {
      provider: s.provider, handle: tokens.email, name: tokens.name, scope: s.scope, capabilities: s.capabilities, tokens,
    });
  }

  /** Tests the connection first; nothing is stored when the test fails. */
  async connectImap(ctx: RequestContext, params: ImapSmtpParams, opts: { scope?: 'user' | 'tenant'; capabilities?: Capability[]; channelType?: 'email' | 'shared_inbox'; aliases?: string[] } = {}): Promise<AccountView> {
    await new ImapDriver(params).testConnection();
    return this.upsert(ctx, {
      provider: 'imap_smtp_caldav', handle: params.imap.user, name: null, scope: opts.scope ?? 'user',
      capabilities: opts.capabilities ?? (params.caldav ? ['mail', 'calendar'] : ['mail']), params: this.box.encrypt(JSON.stringify(params)),
      aliases: opts.aliases, channelType: opts.channelType,
    });
  }

  async testImap(params: ImapSmtpParams): Promise<{ ok: true; folders: number } | { ok: false; error: string; auth: boolean }> {
    try {
      const r = await new ImapDriver(params).testConnection();
      return { ok: true, folders: r.folders };
    } catch (e) {
      return { ok: false, error: (e as Error).message, auth: e instanceof AuthError };
    }
  }

  imapParams(a: AccountRow): ImapSmtpParams {
    if (!a.connection_params_enc) throw new Error('Account has no connection parameters');
    return JSON.parse(this.box.decrypt(a.connection_params_enc)) as ImapSmtpParams;
  }

  /** Returns a valid access token, refreshing (and persisting) it when expiring within a minute. */
  async accessToken(ctx: RequestContext, a: AccountRow): Promise<string> {
    if (a.provider === 'imap_smtp_caldav' || a.provider === 'inbound') throw new Error('This account has no OAuth token');
    if (!a.access_token_enc) throw new AuthError('Account has no access token');
    const fresh = !a.token_expires_at || new Date(a.token_expires_at).getTime() - Date.now() > 60_000;
    if (fresh) return this.box.decrypt(a.access_token_enc);
    if (!a.refresh_token_enc) throw new AuthError('Access token expired and no refresh token is stored');
    try {
      const t = await this.oauth.refresh(a.provider, this.box.decrypt(a.refresh_token_enc));
      await this.db.withTenantTx(ctx, (tx) =>
        tx.execute(
          sql`update connected_account set access_token_enc = ${this.box.encrypt(t.accessToken)},
              refresh_token_enc = coalesce(${t.refreshToken ? this.box.encrypt(t.refreshToken) : null}, refresh_token_enc),
              token_expires_at = ${t.expiresAt.toISOString()}, auth_failed_at = null where id = ${a.id}`,
        ),
      );
      a.token_expires_at = t.expiresAt.toISOString();
      a.access_token_enc = this.box.encrypt(t.accessToken);
      return t.accessToken;
    } catch (e) {
      if ((e as { invalidGrant?: boolean }).invalidGrant) {
        await this.markAuthFailed(ctx, a.id);
        throw new AuthError('Refresh token was revoked');
      }
      throw e;
    }
  }

  async markAuthFailed(ctx: RequestContext, id: string): Promise<void> {
    await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`update connected_account set auth_failed_at = now() where id = ${id}`));
  }

  async setAliases(ctx: RequestContext, id: string, aliases: string[]): Promise<void> {
    await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`update connected_account set aliases = ${pgTextArray(aliases.map((x) => x.toLowerCase()))} where id = ${id} and tenant_id = ${ctx.tenantId}`));
  }
}
