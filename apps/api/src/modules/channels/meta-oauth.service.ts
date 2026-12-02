import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { PermissionFlag } from '@kasuwa/shared';
import { EncryptionService } from '../../core/crypto/encryption.service';
import { DbService, row, rows } from '../../core/db/db.service';
import { badRequest, notFound, unprocessable } from '../../core/http/problem';
import { PermissionService } from '../../core/permissions/permission.service';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { ChannelAccountsService, type ChannelAccount } from './accounts.service';

export const META_FETCH = Symbol('META_FETCH');
export const META_CONFIG = Symbol('META_CONFIG');
type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

/** The channel kinds Facebook sign-in can connect, and the provider driver each one uses. */
export const META_KINDS = { WHATSAPP: 'meta_cloud', MESSENGER: 'meta_messenger', INSTAGRAM: 'meta_instagram' } as const;
export type MetaKind = keyof typeof META_KINDS;

const SCOPES: Record<MetaKind, string[]> = {
  WHATSAPP: ['whatsapp_business_management', 'whatsapp_business_messaging', 'business_management'],
  MESSENGER: ['pages_show_list', 'pages_messaging', 'pages_manage_metadata'],
  INSTAGRAM: ['pages_show_list', 'instagram_basic', 'instagram_manage_messages', 'pages_manage_metadata'],
};

export type MetaConfig = { appId: string; appSecret: string; graphVersion: string; redirectBase: string; webBase: string; stateSecret: string };

export function metaConfigFromEnv(env: NodeJS.ProcessEnv = process.env): MetaConfig {
  return {
    appId: env.META_APP_ID ?? '',
    appSecret: env.META_APP_SECRET ?? '',
    graphVersion: env.META_GRAPH_VERSION ?? 'v21.0',
    redirectBase: (env.OAUTH_REDIRECT_BASE ?? env.API_URL ?? `http://localhost:${env.PORT ?? 4100}`).replace(/\/$/, ''),
    webBase: (env.WEB_URL ?? 'http://localhost:3100').replace(/\/$/, ''),
    stateSecret: env.ENCRYPTION_KEY ?? '',
  };
}

/** One thing the signed-in person can connect: a WhatsApp number, a Facebook Page or an Instagram account. */
export type MetaAsset = { id: string; label: string; detail: string | null; wabaId?: string; pageId?: string; pageToken?: string };
type SessionRow = { id: string; kind: MetaKind; tokens_enc: string; assets: MetaAsset[]; expires_at: string; member_id: string | null };

type State = { t: string; m: string | null; k: MetaKind; exp: number; n: string };

const graph = async <T,>(f: Fetch, url: string, init?: RequestInit): Promise<T> => {
  const res = await f(url, init);
  const j = (await res.json().catch(() => ({}))) as T & { error?: { message?: string } };
  if (!res.ok) throw new Error(j.error?.message ?? `Meta returned ${res.status}`);
  return j;
};

/**
 * "Continue with Facebook": the OAuth dance that replaces pasting tokens. The browser never sees a token: the callback exchanges the code,
 * finds what the person can connect, keeps the token encrypted in a short-lived session and sends the browser back to pick one.
 * Needs META_APP_ID and META_APP_SECRET; without them the start call explains what to configure.
 */
@Injectable()
export class MetaOAuthService {
  constructor(
    private readonly db: DbService,
    private readonly enc: EncryptionService,
    private readonly perms: PermissionService,
    private readonly accounts: ChannelAccountsService,
    @Optional() @Inject(META_FETCH) private readonly fetchFn: Fetch = fetch,
    @Optional() @Inject(META_CONFIG) private readonly cfg: MetaConfig = metaConfigFromEnv(),
  ) {}

  configured(): boolean {
    return !!this.cfg.appId && !!this.cfg.appSecret;
  }

  status() {
    return { configured: this.configured(), kinds: Object.keys(META_KINDS), needs: this.configured() ? [] : ['META_APP_ID', 'META_APP_SECRET'] };
  }

  redirectUri(): string {
    return `${this.cfg.redirectBase}/api/v1/channels/meta/oauth/callback`;
  }

  private sign(s: Omit<State, 'exp' | 'n'>): string {
    const body = Buffer.from(JSON.stringify({ ...s, exp: Date.now() + 10 * 60_000, n: randomBytes(8).toString('hex') } satisfies State)).toString('base64url');
    return `${body}.${createHmac('sha256', this.cfg.stateSecret).update(body).digest('base64url')}`;
  }

  private verify(state: string): State {
    const [body, sig] = state.split('.');
    if (!body || !sig) throw new Error('Invalid state');
    const expected = createHmac('sha256', this.cfg.stateSecret).update(body).digest();
    const given = Buffer.from(sig, 'base64url');
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw new Error('Invalid state');
    const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as State;
    if (p.exp < Date.now()) throw new Error('This sign-in expired. Start again.');
    return p;
  }

  start(ctx: RequestContext, kind: MetaKind): { url: string } {
    this.perms.assertFlag(ctx, PermissionFlag.CHANNELS_MANAGE);
    if (!this.configured()) throw unprocessable('Facebook sign-in is not set up on this server. Set META_APP_ID and META_APP_SECRET (a Meta app with the WhatsApp, Messenger and Instagram products).');
    const qs = new URLSearchParams({
      client_id: this.cfg.appId, redirect_uri: this.redirectUri(), response_type: 'code', scope: SCOPES[kind].join(','),
      state: this.sign({ t: ctx.tenantId, m: ctx.memberId ?? null, k: kind }),
    });
    return { url: `https://www.facebook.com/${this.cfg.graphVersion}/dialog/oauth?${qs}` };
  }

  private g(path: string, token: string, params: Record<string, string> = {}): string {
    return `https://graph.facebook.com/${this.cfg.graphVersion}${path}?${new URLSearchParams({ access_token: token, ...params })}`;
  }

  private async tokenFor(code: string): Promise<string> {
    const short = await graph<{ access_token?: string }>(this.fetchFn, `https://graph.facebook.com/${this.cfg.graphVersion}/oauth/access_token?${new URLSearchParams({
      client_id: this.cfg.appId, client_secret: this.cfg.appSecret, redirect_uri: this.redirectUri(), code })}`);
    if (!short.access_token) throw new Error('Meta did not return an access token');
    // A long-lived token (about 60 days) so the connection does not break the same week.
    const long = await graph<{ access_token?: string }>(this.fetchFn, `https://graph.facebook.com/${this.cfg.graphVersion}/oauth/access_token?${new URLSearchParams({
      grant_type: 'fb_exchange_token', client_id: this.cfg.appId, client_secret: this.cfg.appSecret, fb_exchange_token: short.access_token })}`).catch(() => null);
    return long?.access_token ?? short.access_token;
  }

  /** What this person can connect for the kind asked for. */
  async assetsFor(kind: MetaKind, token: string): Promise<MetaAsset[]> {
    if (kind === 'WHATSAPP') {
      const dbg = await graph<{ data?: { granular_scopes?: { scope: string; target_ids?: string[] }[] } }>(this.fetchFn, this.g('/debug_token', `${this.cfg.appId}|${this.cfg.appSecret}`, { input_token: token }));
      const wabas = dbg.data?.granular_scopes?.find((s) => s.scope === 'whatsapp_business_management')?.target_ids ?? [];
      const out: MetaAsset[] = [];
      for (const waba of wabas) {
        const nums = await graph<{ data?: { id: string; display_phone_number?: string; verified_name?: string }[] }>(this.fetchFn, this.g(`/${waba}/phone_numbers`, token, { fields: 'id,display_phone_number,verified_name' }));
        for (const n of nums.data ?? []) out.push({ id: n.id, label: n.verified_name || n.display_phone_number || n.id, detail: n.display_phone_number ?? null, wabaId: waba });
      }
      return out;
    }
    const pages = await graph<{ data?: { id: string; name: string; access_token?: string; instagram_business_account?: { id: string; username?: string } }[] }>(this.fetchFn,
      this.g('/me/accounts', token, { fields: 'id,name,access_token,instagram_business_account{id,username}', limit: '100' }));
    const out: MetaAsset[] = [];
    for (const p of pages.data ?? []) {
      if (kind === 'MESSENGER') out.push({ id: p.id, label: p.name, detail: 'Facebook Page', pageId: p.id, pageToken: p.access_token });
      else if (p.instagram_business_account) out.push({ id: p.instagram_business_account.id, label: p.instagram_business_account.username ? `@${p.instagram_business_account.username}` : p.name, detail: p.name, pageId: p.id, pageToken: p.access_token });
    }
    return out;
  }

  /** Provider redirect target: stores the session and returns where to send the browser. Never throws; failures become a message in the URL. */
  async callback(q: { code?: string; state?: string; error?: string; error_description?: string }): Promise<string> {
    const back = (tenantSlug: string | null, params: Record<string, string>) => `${this.cfg.webBase}/${tenantSlug ? `${tenantSlug}/` : ''}settings/channels?${new URLSearchParams(params)}`;
    let st: State;
    try {
      if (q.error || !q.code || !q.state) throw new Error(q.error_description ?? 'Facebook sign-in was cancelled.');
      st = this.verify(q.state);
    } catch (e) {
      return back(null, { metaError: (e as Error).message });
    }
    const slug = (await row<{ slug: string }>(this.db.ownerDb, sql`select slug from tenant where id = ${st.t}`))?.slug ?? null;
    try {
      const token = await this.tokenFor(q.code!);
      const assets = await this.assetsFor(st.k, token);
      if (!assets.length) throw new Error(st.k === 'WHATSAPP' ? 'No WhatsApp Business number was shared. Run sign-in again and select your account.' : 'No Facebook Page was shared. Run sign-in again and select a Page.');
      const id = await this.db.withTenantTx(systemContext(st.t), async (tx) => (await row<{ id: string }>(tx, sql`insert into channel_oauth_session (tenant_id, member_id, kind, tokens_enc, assets, expires_at)
        values (${st.t}, ${st.m}, ${st.k}, ${this.enc.encrypt(JSON.stringify({ userToken: token }))}, ${JSON.stringify(assets)}::jsonb, now() + interval '30 minutes') returning id`))!.id);
      return back(slug, { metaConnect: id });
    } catch (e) {
      return back(slug, { metaError: (e as Error).message });
    }
  }

  private async load(ctx: RequestContext, id: string): Promise<SessionRow> {
    const r = await this.db.withTenantTx(ctx, (tx) => row<SessionRow>(tx, sql`select id, kind, tokens_enc, assets, expires_at, member_id from channel_oauth_session where id = ${id} and expires_at > now() and consumed_at is null`));
    if (!r) throw notFound('This Facebook sign-in has expired. Start again.');
    return r;
  }

  /** What the person can pick from. Tokens are never included. */
  async session(ctx: RequestContext, id: string) {
    this.perms.assertFlag(ctx, PermissionFlag.CHANNELS_MANAGE);
    const r = await this.load(ctx, id);
    return { id: r.id, kind: r.kind, provider: META_KINDS[r.kind], assets: r.assets.map((a) => ({ id: a.id, label: a.label, detail: a.detail })) };
  }

  /** Creates the channel account from the chosen asset, with the credentials the provider driver expects. */
  async connect(ctx: RequestContext, id: string, body: unknown): Promise<ChannelAccount> {
    this.perms.assertFlag(ctx, PermissionFlag.CHANNELS_MANAGE);
    const b = z.object({ assetId: z.string().min(1), name: z.string().trim().min(1).max(120).optional() }).safeParse(body);
    if (!b.success) throw badRequest('Pick what to connect');
    const s = await this.load(ctx, id);
    const asset = s.assets.find((a) => a.id === b.data.assetId);
    if (!asset) throw badRequest('That item was not part of your Facebook sign-in');
    const { userToken } = JSON.parse(this.enc.decrypt(s.tokens_enc)) as { userToken: string };
    const verifyToken = randomBytes(16).toString('hex');
    const common = { appSecret: this.cfg.appSecret, verifyToken };
    const input = s.kind === 'WHATSAPP'
      ? { kind: s.kind, provider: META_KINDS.WHATSAPP, name: b.data.name ?? asset.label, identifier: asset.id, displayPhone: asset.detail, credentials: { ...common, accessToken: userToken, wabaId: asset.wabaId ?? '' }, config: { connectedWith: 'facebook' } }
      : { kind: s.kind, provider: META_KINDS[s.kind], name: b.data.name ?? asset.label, identifier: asset.id, credentials: { ...common, accessToken: asset.pageToken ?? userToken }, config: { connectedWith: 'facebook', pageId: asset.pageId } };
    const account = await this.accounts.create(ctx, input);
    // Best effort: ask Meta to deliver this account's messages to the app's webhook. A failure leaves the account created; the admin can finish in the Meta console.
    const target = s.kind === 'WHATSAPP' ? asset.wabaId : asset.pageId;
    if (target) {
      const tok = s.kind === 'WHATSAPP' ? userToken : (asset.pageToken ?? userToken);
      await this.fetchFn(this.g(`/${target}/subscribed_apps`, tok, s.kind === 'WHATSAPP' ? {} : { subscribed_fields: 'messages,messaging_postbacks' }), { method: 'POST' }).catch(() => undefined);
    }
    await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`update channel_oauth_session set consumed_at = now() where id = ${id}`));
    return account;
  }

  /** Housekeeping for the nightly sweep: sessions nobody finished. */
  async purgeExpired(): Promise<number> {
    const r = await rows<{ id: string }>(this.db.ownerDb, sql`delete from channel_oauth_session where expires_at < now() - interval '1 day' returning id`);
    return r.length;
  }
}
