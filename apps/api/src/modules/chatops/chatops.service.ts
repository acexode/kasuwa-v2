import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DbService, row, rows, toIso, type Tx } from '../../core/db/db.service';
import { APP_CONFIG, type AppConfig } from '../../core/config/config';
import { pgArray } from '../portal/pg';
import { EncryptionService } from '../../core/crypto/encryption.service';
import { conflict, forbidden, notFound, parse, unauthorized, unprocessable } from '../../core/http/problem';
import { safeFetch } from '../../core/http/ssrf';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { LogProvider, SlackProvider, TeamsProvider } from './providers';
import type { ChatHttp, ChatMessage, ChatOpsProvider, ChatTarget, InstallSecrets, ProviderId, ResolvedInstall } from './types';

export const PROVIDER_IDS: ProviderId[] = ['slack', 'teams', 'log'];
export const EVENT_TYPES = ['assignment', 'mention', 'approval', 'sla.warning', 'sla.breached'] as const;
export const LINK_CODE_TTL_MINUTES = 15;
const STATE_TTL_SECONDS = 600;

const defaultHttp: ChatHttp = async (url, init) => {
  const res = await safeFetch(url, { method: init.method, headers: init.headers as Record<string, string> | undefined, body: init.body as string | undefined, timeoutMs: 10_000, httpsOnly: true });
  return { status: res.status, json: () => res.json() as Promise<unknown> };
};

const installSchema = z.object({
  provider: z.enum(['teams', 'log']),
  externalTeamId: z.string().trim().min(1).max(200),
  teamName: z.string().trim().max(200).optional(),
  defaultChannel: z.string().trim().max(200).optional(),
  secrets: z.object({ webhookUrl: z.string().url().startsWith('https://').optional(), securityToken: z.string().min(8).max(500).optional(), signingSecret: z.string().min(8).max(500).optional(), botToken: z.string().max(500).optional() }).strict(),
});
const routesSchema = z.array(z.object({ eventType: z.string().regex(/^[a-z][a-z._]{1,40}$/), channel: z.string().trim().min(1).max(200) })).max(50);

type InstallRow = { id: string; tenant_id: string; provider: ProviderId; external_team_id: string; team_name: string | null; secrets_enc: string | null; default_channel: string | null; scopes: string | null; status: string; created_at: string };
const presentInstall = (r: InstallRow) => ({ id: r.id, provider: r.provider, externalTeamId: r.external_team_id, teamName: r.team_name, defaultChannel: r.default_channel, scopes: r.scopes, status: r.status, createdAt: toIso(r.created_at) });

/** Per-tenant chat integrations: install records, event routes, user links, delivery log. */
@Injectable()
export class ChatOpsService {
  private readonly log = new Logger(ChatOpsService.name);
  /** Replaceable for tests. */
  http: ChatHttp = defaultHttp;
  readonly providers: Record<ProviderId, ChatOpsProvider>;

  constructor(private readonly dbs: DbService, private readonly crypto: EncryptionService, @Inject(APP_CONFIG) private readonly config: AppConfig) {
    this.providers = {
      slack: new SlackProvider(() => this.http, () => process.env.SLACK_SIGNING_SECRET),
      teams: new TeamsProvider(() => this.http),
      log: new LogProvider(),
    };
  }

  /* ---------- installs ---------- */

  private open(r: InstallRow): ResolvedInstall {
    const secrets = r.secrets_enc ? (JSON.parse(this.crypto.decrypt(r.secrets_enc)) as InstallSecrets) : {};
    return { id: r.id, tenantId: r.tenant_id, provider: r.provider, externalTeamId: r.external_team_id, teamName: r.team_name, defaultChannel: r.default_channel, secrets };
  }

  async installs(ctx: RequestContext) {
    return (await this.dbs.withTenantTx(ctx, (tx) => rows<InstallRow>(tx, sql`select * from chatops_install where status = 'active' order by created_at`))).map(presentInstall);
  }

  /** Records an install (OAuth callback or manual), and routes the workspace to this tenant. One workspace belongs to one tenant. */
  async saveInstall(tenantId: string, input: { provider: ProviderId; externalTeamId: string; teamName?: string | null; defaultChannel?: string | null; scopes?: string | null; secrets: InstallSecrets; installedBy?: string | null }) {
    const tenantSlug = (await row<{ slug: string }>(this.dbs.db, sql`select slug from tenant where id = ${tenantId}`))?.slug;
    if (!tenantSlug) throw notFound('Tenant not found');
    const owner = await this.dbs.withGlobalTx((g) => row<{ tenant_slug: string }>(g, sql`select tenant_slug from chatops_team_route where provider = ${input.provider} and external_team_id = ${input.externalTeamId}`));
    if (owner && owner.tenant_slug !== tenantSlug) throw conflict('That workspace is already connected to another Kasuwa account');
    const enc = this.crypto.encrypt(JSON.stringify(input.secrets));
    const r = await this.dbs.withTenantTx(systemContext(tenantId), (tx) => row<InstallRow>(tx, sql`
      insert into chatops_install (tenant_id, provider, external_team_id, team_name, secrets_enc, default_channel, scopes, installed_by, status)
      values (${tenantId}, ${input.provider}, ${input.externalTeamId}, ${input.teamName ?? null}, ${enc}, ${input.defaultChannel ?? null}, ${input.scopes ?? null}, ${input.installedBy ?? null}, 'active')
      on conflict (tenant_id, provider, external_team_id) do update set team_name = excluded.team_name, secrets_enc = excluded.secrets_enc, scopes = excluded.scopes, status = 'active',
        default_channel = coalesce(excluded.default_channel, chatops_install.default_channel), updated_at = now(), last_forwarded_at = now()
      returning *`));
    await this.dbs.withGlobalTx((g) => g.execute(sql`insert into chatops_team_route (provider, external_team_id, tenant_slug) values (${input.provider}, ${input.externalTeamId}, ${tenantSlug}) on conflict do nothing`));
    return presentInstall(r!);
  }

  async createManual(ctx: RequestContext, input: unknown) {
    const b = parse(installSchema, input);
    if (b.provider === 'log' && process.env.NODE_ENV === 'production') throw forbidden('The log driver is not available in production');
    if (b.provider === 'teams' && !b.secrets.webhookUrl) throw unprocessable('A Teams install needs the channel webhook URL', [{ field: 'secrets.webhookUrl', message: 'Required' }]);
    return this.saveInstall(ctx.tenantId, { provider: b.provider, externalTeamId: b.externalTeamId, teamName: b.teamName, defaultChannel: b.defaultChannel, secrets: b.secrets, installedBy: ctx.memberId });
  }

  async revoke(ctx: RequestContext, id: string): Promise<void> {
    const r = await this.dbs.withTenantTx(ctx, (tx) => row<{ provider: string; external_team_id: string }>(tx, sql`update chatops_install set status = 'revoked', secrets_enc = null, updated_at = now() where id = ${id} and status = 'active' returning provider, external_team_id`));
    if (!r) throw notFound('Install not found');
    await this.dbs.withGlobalTx((g) => g.execute(sql`delete from chatops_team_route where provider = ${r.provider} and external_team_id = ${r.external_team_id}`));
  }

  async routes(ctx: RequestContext, installId: string) {
    return (await this.dbs.withTenantTx(ctx, (tx) => rows<{ event_type: string; channel: string; enabled: boolean }>(tx, sql`select event_type, channel, enabled from chatops_route where install_id = ${installId} order by event_type, channel`)))
      .map((r) => ({ eventType: r.event_type, channel: r.channel, enabled: r.enabled }));
  }

  async setRoutes(ctx: RequestContext, installId: string, input: unknown) {
    const b = parse(routesSchema, input);
    await this.dbs.withTenantTx(ctx, async (tx) => {
      if (!(await row(tx, sql`select 1 from chatops_install where id = ${installId} and status = 'active'`))) throw notFound('Install not found');
      await tx.execute(sql`delete from chatops_route where install_id = ${installId}`);
      for (const r of b) await tx.execute(sql`insert into chatops_route (tenant_id, install_id, event_type, channel) values (${ctx.tenantId}, ${installId}, ${r.eventType}, ${r.channel}) on conflict do nothing`);
    });
    return this.routes(ctx, installId);
  }

  async sendTest(ctx: RequestContext, installId: string) {
    const install = await this.installById(ctx.tenantId, installId);
    if (!install) throw notFound('Install not found');
    await this.deliver(install, {}, { title: 'Kasuwa is connected', text: 'This is a test message from your Kasuwa chat integration.' }, { eventType: 'test' });
    return { sent: true };
  }

  async messages(ctx: RequestContext) {
    return (await this.dbs.withTenantTx(ctx, (tx) => rows<{ id: string; event_type: string; channel: string | null; status: string; error: string | null; created_at: string; subject_object: string | null; subject_id: string | null }>(tx,
      sql`select id, event_type, channel, status, error, created_at, subject_object, subject_id from chatops_message order by created_at desc limit 100`)))
      .map((m) => ({ id: m.id, eventType: m.event_type, channel: m.channel, status: m.status, error: m.error, createdAt: toIso(m.created_at), subject: m.subject_object ? { object: m.subject_object, id: m.subject_id } : null }));
  }

  async installById(tenantId: string, id: string): Promise<ResolvedInstall | null> {
    const r = await this.dbs.withTenantTx(systemContext(tenantId), (tx) => row<InstallRow>(tx, sql`select * from chatops_install where id = ${id} and status = 'active'`));
    return r ? this.open(r) : null;
  }

  async activeInstalls(tenantId: string, tx?: Tx): Promise<ResolvedInstall[]> {
    const run = (t: Tx) => rows<InstallRow>(t, sql`select * from chatops_install where status = 'active'`);
    const r = tx ? await run(tx) : await this.dbs.withTenantTx(systemContext(tenantId), run);
    return r.map((x) => this.open(x));
  }

  /** Inbound requests carry only the workspace id: find the tenant and install it belongs to. Unknown means "not installed". */
  async byWorkspace(provider: ProviderId, externalTeamId: string): Promise<ResolvedInstall | null> {
    const route = await this.dbs.withGlobalTx((g) => row<{ tenant_slug: string }>(g, sql`select tenant_slug from chatops_team_route where provider = ${provider} and external_team_id = ${externalTeamId}`));
    if (!route) return null;
    const t = await row<{ id: string; status: string }>(this.dbs.db, sql`select id, status from tenant where slug = ${route.tenant_slug}`);
    if (!t || t.status !== 'active') return null;
    const r = await this.dbs.withTenantTx(systemContext(t.id), (tx) => row<InstallRow>(tx, sql`select * from chatops_install where provider = ${provider} and external_team_id = ${externalTeamId} and status = 'active'`));
    return r ? this.open(r) : null;
  }

  /* ---------- delivery ---------- */

  /** Sends one message and writes the delivery log. `eventId` makes redelivered events idempotent per destination. Never throws. */
  async deliver(install: ResolvedInstall, target: ChatTarget, msg: ChatMessage, meta: { eventType: string; eventId?: string; subject?: { object: string; id: string } }): Promise<boolean> {
    const dest = target.userId ? `dm:${target.userId}` : (target.channel ?? install.defaultChannel ?? '(default)');
    const ctx = systemContext(install.tenantId);
    const claimed = await this.dbs.withTenantTx(ctx, (tx) => row<{ id: string }>(tx, sql`
      insert into chatops_message (tenant_id, install_id, event_type, channel, subject_object, subject_id, payload, status, event_id)
      values (${install.tenantId}, ${install.id}, ${meta.eventType}, ${dest}, ${meta.subject?.object ?? null}, ${meta.subject?.id ?? null}, ${JSON.stringify({ title: msg.title })}::jsonb, 'pending', ${meta.eventId ?? null})
      on conflict (tenant_id, event_id, install_id, channel) where event_id is not null do nothing returning id`));
    if (!claimed) return false;
    try {
      const res = await this.providers[install.provider].postMessage(install, target, msg);
      await this.dbs.withTenantTx(ctx, (tx) => tx.execute(sql`update chatops_message set status = 'sent', external_ref = ${res.ref} where id = ${claimed.id}`));
      return true;
    } catch (e) {
      this.log.warn(`chat delivery failed (${install.provider}): ${(e as Error).message}`);
      await this.dbs.withTenantTx(ctx, (tx) => tx.execute(sql`update chatops_message set status = 'failed', error = ${(e as Error).message.slice(0, 500)} where id = ${claimed.id}`));
      return false;
    }
  }

  /**
   * Fans an event out: to every enabled channel route for `eventType`, and as a direct message to each listed member who
   * linked their chat account on that install. `dmActions` only travel in DMs (they act as the person who clicks).
   */
  async notify(tenantId: string, eventType: string, msg: ChatMessage, opts: { eventId?: string; subject?: { object: string; id: string }; memberIds?: string[]; dmActions?: ChatMessage['actions'] } = {}): Promise<number> {
    const ctx = systemContext(tenantId);
    const installs = await this.activeInstalls(tenantId);
    if (!installs.length) return 0;
    let sent = 0;
    for (const install of installs) {
      const routes = await this.dbs.withTenantTx(ctx, (tx) => rows<{ channel: string }>(tx, sql`select channel from chatops_route where install_id = ${install.id} and event_type = ${eventType} and enabled`));
      for (const r of routes) if (await this.deliver(install, { channel: r.channel }, msg, { eventType, eventId: opts.eventId, subject: opts.subject })) sent++;
      if (opts.memberIds?.length) {
        const links = await this.dbs.withTenantTx(ctx, (tx) => rows<{ external_user_id: string }>(tx, sql`select external_user_id from chatops_user_link where install_id = ${install.id} and member_id = any(${pgArray(opts.memberIds!)}::uuid[])`));
        for (const l of links) {
          if (await this.deliver(install, { userId: l.external_user_id }, { ...msg, actions: opts.dmActions ?? msg.actions }, { eventType, eventId: opts.eventId, subject: opts.subject })) sent++;
        }
      }
    }
    return sent;
  }

  /* ---------- linking chat users to members ---------- */

  async linkedMember(install: ResolvedInstall, externalUserId: string): Promise<string | null> {
    const r = await this.dbs.withTenantTx(systemContext(install.tenantId), (tx) => row<{ member_id: string }>(tx, sql`
      select l.member_id from chatops_user_link l join tenant_member m on m.id = l.member_id where l.install_id = ${install.id} and l.external_user_id = ${externalUserId} and m.status = 'active'`));
    return r?.member_id ?? null;
  }

  /** One-time code the chat user types into Kasuwa while signed in, proving the same person owns both accounts. */
  async createLinkCode(install: ResolvedInstall, externalUserId: string): Promise<string> {
    const code = randomBytes(4).toString('hex').toUpperCase();
    await this.dbs.withTenantTx(systemContext(install.tenantId), async (tx) => {
      await tx.execute(sql`delete from chatops_link_code where install_id = ${install.id} and external_user_id = ${externalUserId} and used_at is null`);
      await tx.execute(sql`insert into chatops_link_code (tenant_id, install_id, external_user_id, code_hash, expires_at) values (${install.tenantId}, ${install.id}, ${externalUserId}, ${this.hashCode(code)}, now() + make_interval(mins => ${LINK_CODE_TTL_MINUTES}))`);
    });
    return code;
  }

  private hashCode(code: string): string {
    return createHash('sha256').update(code.trim().toUpperCase()).digest('hex');
  }

  async confirmLink(ctx: RequestContext, code: string) {
    if (!ctx.memberId) throw forbidden('Only members can link a chat account');
    return this.dbs.withTenantTx(ctx, async (tx) => {
      const c = await row<{ id: string; install_id: string; external_user_id: string }>(tx, sql`
        select id, install_id, external_user_id from chatops_link_code where code_hash = ${this.hashCode(code)} and used_at is null and expires_at > now() for update`);
      if (!c) throw unprocessable('That code is wrong or has expired', [{ field: 'code', message: 'Invalid code' }]);
      await tx.execute(sql`update chatops_link_code set used_at = now() where id = ${c.id}`);
      await tx.execute(sql`delete from chatops_user_link where install_id = ${c.install_id} and (external_user_id = ${c.external_user_id} or member_id = ${ctx.memberId})`);
      const l = await row<{ id: string }>(tx, sql`insert into chatops_user_link (tenant_id, install_id, external_user_id, member_id) values (${ctx.tenantId}, ${c.install_id}, ${c.external_user_id}, ${ctx.memberId}) returning id`);
      return { id: l!.id, installId: c.install_id };
    });
  }

  async myLinks(ctx: RequestContext) {
    return (await this.dbs.withTenantTx(ctx, (tx) => rows<{ id: string; install_id: string; provider: string; team_name: string | null }>(tx, sql`
      select l.id, l.install_id, i.provider, i.team_name from chatops_user_link l join chatops_install i on i.id = l.install_id where l.member_id = ${ctx.memberId}`)))
      .map((l) => ({ id: l.id, installId: l.install_id, provider: l.provider, teamName: l.team_name }));
  }

  async unlink(ctx: RequestContext, id: string): Promise<void> {
    const r = await this.dbs.withTenantTx(ctx, (tx) => tx.execute(sql`delete from chatops_user_link where id = ${id} and member_id = ${ctx.memberId}`));
    if (!r.rowCount) throw notFound('Link not found');
  }

  /* ---------- OAuth state (signed, short-lived, bound to the member who started the install) ---------- */

  private stateKey(): Buffer {
    return createHash('sha256').update(`chatops-state:${this.config.ENCRYPTION_KEY}`).digest();
  }

  signState(payload: { tenantId: string; memberId: string; provider: string }): string {
    const body = Buffer.from(JSON.stringify({ ...payload, exp: Math.floor(Date.now() / 1000) + STATE_TTL_SECONDS })).toString('base64url');
    return `${body}.${createHmac('sha256', this.stateKey()).update(body).digest('base64url')}`;
  }

  verifyState(state: string | undefined, provider: string): { tenantId: string; memberId: string } {
    const [body, sig] = (state ?? '').split('.');
    if (!body || !sig) throw unauthorized('Invalid state');
    const expected = createHmac('sha256', this.stateKey()).update(body).digest('base64url');
    if (expected.length !== sig.length || !timingSafeEqual(Buffer.from(expected), Buffer.from(sig))) throw unauthorized('Invalid state');
    const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as { tenantId: string; memberId: string; provider: string; exp: number };
    if (p.provider !== provider || p.exp < Date.now() / 1000) throw unauthorized('This install link has expired');
    return { tenantId: p.tenantId, memberId: p.memberId };
  }

  /* ---------- Slack OAuth v2 ---------- */

  slackInstallUrl(ctx: RequestContext): string {
    const clientId = process.env.SLACK_CLIENT_ID;
    if (!clientId) throw unprocessable('Slack is not configured on this server (SLACK_CLIENT_ID)');
    const redirect = `${process.env.API_URL ?? 'http://localhost:4100'}/api/v1/chatops/slack/callback`;
    const q = new URLSearchParams({ client_id: clientId, scope: 'chat:write,commands,im:write', redirect_uri: redirect, state: this.signState({ tenantId: ctx.tenantId, memberId: ctx.memberId ?? '', provider: 'slack' }) });
    return `https://slack.com/oauth/v2/authorize?${q.toString()}`;
  }

  async slackCallback(code: string | undefined, state: string | undefined) {
    const st = this.verifyState(state, 'slack');
    if (!code) throw unprocessable('Slack did not send an authorisation code');
    const clientId = process.env.SLACK_CLIENT_ID;
    const secret = process.env.SLACK_CLIENT_SECRET;
    if (!clientId || !secret) throw unprocessable('Slack is not configured on this server');
    const redirect = `${process.env.API_URL ?? 'http://localhost:4100'}/api/v1/chatops/slack/callback`;
    const res = await this.http('https://slack.com/api/oauth.v2.access', {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ code, client_id: clientId, client_secret: secret, redirect_uri: redirect }).toString(),
    });
    const j = (await res.json()) as { ok?: boolean; error?: string; access_token?: string; scope?: string; team?: { id?: string; name?: string } };
    if (!j.ok || !j.access_token || !j.team?.id) throw unprocessable(`Slack refused the install: ${j.error ?? 'unknown error'}`);
    return this.saveInstall(st.tenantId, { provider: 'slack', externalTeamId: j.team.id, teamName: j.team.name ?? null, scopes: j.scope ?? null, secrets: { botToken: j.access_token }, installedBy: st.memberId || null });
  }
}
