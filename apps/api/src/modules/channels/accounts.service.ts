import { randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { PermissionFlag, uuidv7 } from '@kasuwa/shared';
import { EncryptionService } from '../../core/crypto/encryption.service';
import { DbService, row, rows, toIso, type Tx } from '../../core/db/db.service';
import { PermissionService } from '../../core/permissions/permission.service';
import { badRequest, notFound, unprocessable } from '../../core/http/problem';
import type { RequestContext } from '../../core/request-context/request-context';
import { emitEvent } from '../security/settings.service';
import { patchSchema } from './patch';
import { ensureStandardTemplates } from './standard-templates';
import { CHANNEL_KINDS, ChannelSendError, DriverRegistry, type ChannelKind, type DriverAccount } from './spi';

export const DRIVER_REGISTRY = Symbol('CHANNEL_DRIVER_REGISTRY');

export const AccountInput = z.object({
  kind: z.enum(CHANNEL_KINDS as [ChannelKind, ...ChannelKind[]]),
  provider: z.string().min(1).max(40),
  name: z.string().min(1).max(120),
  identifier: z.string().max(120).nullish(),
  displayPhone: z.string().max(40).nullish(),
  /** Provider secrets. Stored encrypted and never returned. */
  credentials: z.record(z.string(), z.string()).default({}),
  config: z.record(z.string(), z.unknown()).default({}),
  programmeId: z.string().uuid().nullish(),
  priority: z.number().int().min(0).max(1000).default(100),
  status: z.enum(['ACTIVE', 'DISABLED']).optional(),
});
export const AccountPatch = patchSchema(AccountInput).omit({ kind: true });

type AccountRow = {
  id: string; tenant_id: string; programme_id: string | null; kind: ChannelKind; provider: string; name: string; identifier: string | null; display_phone: string | null;
  credentials_enc: string | null; config: Record<string, unknown>; webhook_token: string; status: string; quality_rating: string | null; priority: number; created_at: string;
};

export type ChannelAccount = {
  id: string; kind: ChannelKind; provider: string; name: string; identifier: string | null; displayPhone: string | null; programmeId: string | null;
  config: Record<string, unknown>; status: string; qualityRating: string | null; priority: number; webhookUrl: string; credentialKeys: string[]; createdAt: string;
};

export type ChannelStatus = 'active' | 'pending' | 'disabled' | 'failed';
export type ChannelOverview = {
  channel: string;
  status: ChannelStatus | 'not_configured';
  /** Settings path below /{tenant}/ that manages this channel. */
  href: string;
  items: { id: string; name: string; detail: string | null; status: ChannelStatus }[];
};

export const publicApiBase = (): string => (process.env.API_URL ?? `http://localhost:${process.env.PORT ?? 4100}`).replace(/\/$/, '');

@Injectable()
export class ChannelAccountsService {
  constructor(
    private readonly db: DbService,
    private readonly enc: EncryptionService,
    private readonly perms: PermissionService,
    @Inject(DRIVER_REGISTRY) readonly drivers: DriverRegistry,
  ) {}

  webhookUrl(token: string): string {
    return `${publicApiBase()}/api/v1/public/channels/${token}`;
  }

  private present(r: AccountRow): ChannelAccount {
    const keys = r.credentials_enc ? Object.keys(JSON.parse(this.enc.decrypt(r.credentials_enc)) as object) : [];
    return {
      id: r.id, kind: r.kind, provider: r.provider, name: r.name, identifier: r.identifier, displayPhone: r.display_phone, programmeId: r.programme_id, config: r.config,
      status: r.status, qualityRating: r.quality_rating, priority: r.priority, webhookUrl: this.webhookUrl(r.webhook_token), credentialKeys: keys, createdAt: toIso(r.created_at),
    };
  }

  /** Decrypted view for drivers. Internal only. */
  toDriverAccount(r: { id: string; identifier: string | null; credentials_enc: string | null; config: Record<string, unknown> }): DriverAccount {
    return { id: r.id, identifier: r.identifier, credentials: r.credentials_enc ? (JSON.parse(this.enc.decrypt(r.credentials_enc)) as Record<string, string>) : {}, config: r.config };
  }

  async create(ctx: RequestContext, raw: unknown): Promise<ChannelAccount> {
    this.perms.assertFlag(ctx, PermissionFlag.CHANNELS_MANAGE);
    const input = AccountInput.parse(raw);
    if (!this.drivers.get(input.kind, input.provider)) throw unprocessable(`No ${input.kind} driver named "${input.provider}"`, [{ field: 'provider', message: 'Unknown provider' }]);
    const token = randomBytes(24).toString('base64url');
    return this.db.withTenantTx(ctx, async (tx) => {
      const r = await row<AccountRow>(tx, sql`insert into channel_account (id, tenant_id, programme_id, kind, provider, name, identifier, display_phone, credentials_enc, config, webhook_token, status, priority)
        values (${uuidv7()}, ${ctx.tenantId}, ${input.programmeId ?? null}, ${input.kind}, ${input.provider}, ${input.name}, ${input.identifier ?? null}, ${input.displayPhone ?? null},
                ${this.enc.encrypt(JSON.stringify(input.credentials))}, ${JSON.stringify(input.config)}::jsonb, ${token}, ${input.status ?? 'ACTIVE'}, ${input.priority}) returning *`);
      return this.present(r!);
    });
  }

  async list(ctx: RequestContext, q: { kind?: string } = {}): Promise<ChannelAccount[]> {
    return this.db.withTenantTx(ctx, async (tx) => (await rows<AccountRow>(tx, sql`select * from channel_account where deleted_at is null ${q.kind ? sql`and kind = ${q.kind}` : sql``} order by created_at`)).map((r) => this.present(r)));
  }

  /**
   * One row per channel for the Communication settings page: every channel kind with its configured entries and a
   * normalised status. Secrets, tokens and webhook URLs are never included.
   */
  async overview(ctx: RequestContext): Promise<ChannelOverview[]> {
    const { accounts, domains, menus } = await this.db.withTenantTx(ctx, async (tx) => ({
      accounts: await rows<{ id: string; kind: ChannelKind; provider: string; name: string; status: string; display_phone: string | null; identifier: string | null }>(tx, sql`select id, kind, provider, name, status, display_phone, identifier from channel_account where deleted_at is null order by created_at`),
      domains: await rows<{ id: string; domain: string; status: string }>(tx, sql`select id, domain, status from sending_domain order by created_at`),
      menus: await rows<{ id: string; name: string; service_code: string; status: string }>(tx, sql`select id, name, service_code, status from ussd_menu order by created_at`),
    }));
    const out = new Map<string, ChannelOverview>();
    const slot = (channel: string, href: string): ChannelOverview => {
      const hit = out.get(channel);
      if (hit) return hit;
      const o: ChannelOverview = { channel, status: 'not_configured', href, items: [] };
      out.set(channel, o);
      return o;
    };
    // The five channels the page always shows, in a stable order, even when nothing is set up.
    for (const [c, h] of [['EMAIL', 'settings/communication'], ['WHATSAPP', 'settings/channels'], ['SMS', 'settings/channels'], ['WEBCHAT', 'settings/channels'], ['USSD', 'chatbots']] as const) slot(c, h);
    for (const d of domains) slot('EMAIL', 'settings/communication').items.push({ id: d.id, name: d.domain, detail: null, status: d.status === 'verified' ? 'active' : d.status === 'failed' ? 'failed' : 'pending' });
    for (const a of accounts) slot(a.kind, 'settings/channels').items.push({ id: a.id, name: a.name, detail: a.display_phone ?? a.identifier ?? a.provider, status: a.status === 'ACTIVE' ? 'active' : 'disabled' });
    for (const m of menus) slot('USSD', 'chatbots').items.push({ id: m.id, name: m.name, detail: m.service_code, status: m.status === 'LIVE' ? 'active' : m.status === 'OFF' ? 'disabled' : 'pending' });
    for (const o of out.values()) {
      const st = o.items.map((i) => i.status);
      o.status = !st.length ? 'not_configured' : st.includes('active') ? 'active' : st.includes('failed') ? 'failed' : st.includes('pending') ? 'pending' : 'disabled';
    }
    return [...out.values()];
  }

  /**
   * Facts the Communication overview shows beside the channel cards: customers who can be reached on at least one
   * channel, messages sent this month per channel kind and the last customer message per connection.
   */
  async summary(ctx: RequestContext): Promise<{ reachable: number; sentThisMonth: Record<string, number>; lastInbound: Record<string, string> }> {
    return this.db.withTenantTx(ctx, async (tx) => {
      const reach = await row<{ n: string }>(tx, sql`select count(*) as n from person where deleted_at is null and (nullif(emails->>'primaryEmail', '') is not null or nullif(phones->>'primaryPhoneNumber', '') is not null)`);
      const sent = await rows<{ kind: string; n: string }>(tx, sql`select a.kind, count(*) as n from chat_message m join channel_account a on a.id = m.channel_account_id where m.direction = 'OUT' and m.created_at >= date_trunc('month', now()) group by a.kind`);
      const mail = await row<{ n: string }>(tx, sql`select count(*) as n from campaign_delivery where sent_at >= date_trunc('month', now()) and status in ('sent', 'delivered', 'bounced', 'complained')`);
      const last = await rows<{ id: string; at: string }>(tx, sql`select channel_account_id as id, max(created_at) as at from chat_message where direction = 'IN' and channel_account_id is not null group by channel_account_id`);
      const sentThisMonth: Record<string, number> = Object.fromEntries(sent.map((r) => [r.kind, Number(r.n)]));
      sentThisMonth.EMAIL = Number(mail?.n ?? 0);
      return { reachable: Number(reach?.n ?? 0), sentThisMonth, lastInbound: Object.fromEntries(last.map((r) => [r.id, toIso(r.at)])) };
    });
  }

  async get(ctx: RequestContext, id: string): Promise<ChannelAccount> {
    return this.db.withTenantTx(ctx, async (tx) => this.present(await this.rowOf(tx, id)));
  }

  async rowOf(tx: Tx, id: string): Promise<AccountRow> {
    if (!z.string().uuid().safeParse(id).success) throw notFound('Channel account not found');
    const r = await row<AccountRow>(tx, sql`select * from channel_account where id = ${id} and deleted_at is null`);
    if (!r) throw notFound('Channel account not found');
    return r;
  }

  async update(ctx: RequestContext, id: string, raw: unknown): Promise<ChannelAccount> {
    this.perms.assertFlag(ctx, PermissionFlag.CHANNELS_MANAGE);
    const p = AccountPatch.parse(raw);
    return this.db.withTenantTx(ctx, async (tx) => {
      const cur = await this.rowOf(tx, id);
      // Credentials merge: send only the keys you want to change.
      const creds = p.credentials ? { ...(cur.credentials_enc ? (JSON.parse(this.enc.decrypt(cur.credentials_enc)) as object) : {}), ...p.credentials } : undefined;
      const r = await row<AccountRow>(tx, sql`update channel_account set
          name = ${p.name ?? cur.name}, identifier = ${p.identifier === undefined ? cur.identifier : p.identifier}, display_phone = ${p.displayPhone === undefined ? cur.display_phone : p.displayPhone},
          provider = ${p.provider ?? cur.provider}, config = ${JSON.stringify(p.config ?? cur.config)}::jsonb, priority = ${p.priority ?? cur.priority}, status = ${p.status ?? cur.status},
          programme_id = ${p.programmeId === undefined ? cur.programme_id : p.programmeId},
          credentials_enc = ${creds ? this.enc.encrypt(JSON.stringify(creds)) : cur.credentials_enc}, updated_at = now()
        where id = ${id} returning *`);
      return this.present(r!);
    });
  }

  async remove(ctx: RequestContext, id: string): Promise<void> {
    this.perms.assertFlag(ctx, PermissionFlag.CHANNELS_MANAGE);
    await this.db.withTenantTx(ctx, async (tx) => {
      await this.rowOf(tx, id);
      await tx.execute(sql`update channel_account set deleted_at = now(), status = 'DISABLED' where id = ${id}`);
    });
  }

  // ---- templates ---------------------------------------------------------------------------------------------------

  async syncTemplates(ctx: RequestContext, id: string): Promise<{ synced: number }> {
    this.perms.assertFlag(ctx, PermissionFlag.CHANNELS_MANAGE);
    const r = await this.db.withTenantTx(ctx, (tx) => this.rowOf(tx, id));
    const driver = this.drivers.require(r.kind, r.provider);
    if (!driver.syncTemplates) throw badRequest(`${r.provider} has no templates`);
    let remote;
    try {
      remote = await driver.syncTemplates(this.toDriverAccount(r));
    } catch (e) {
      if (e instanceof ChannelSendError) throw unprocessable(e.message);
      throw e;
    }
    await this.db.withTenantTx(ctx, async (tx) => {
      for (const t of remote) await this.upsertTemplate(tx, ctx.tenantId, id, t);
    });
    return { synced: remote.length };
  }

  async upsertTemplate(tx: Tx, tenantId: string, accountId: string, t: { name: string; language: string; category?: string; status?: string; components?: unknown; externalId?: string }): Promise<void> {
    const category = ['MARKETING', 'UTILITY', 'AUTHENTICATION', 'SERVICE'].includes(String(t.category).toUpperCase()) ? String(t.category).toUpperCase() : 'UTILITY';
    const status = ['PENDING', 'APPROVED', 'REJECTED', 'PAUSED', 'DISABLED'].includes(String(t.status).toUpperCase()) ? String(t.status).toUpperCase() : 'PENDING';
    await tx.execute(sql`insert into channel_template (tenant_id, channel_account_id, name, language, category, status, components, external_id)
      values (${tenantId}, ${accountId}, ${t.name}, ${t.language}, ${category}, ${status}, ${JSON.stringify(t.components ?? [])}::jsonb, ${t.externalId ?? null})
      on conflict (channel_account_id, name, language) do update set category = excluded.category, status = excluded.status,
        components = case when ${t.components === undefined} then channel_template.components else excluded.components end, external_id = coalesce(excluded.external_id, channel_template.external_id), updated_at = now()`);
  }

  async listTemplates(ctx: RequestContext, q: { channel?: string; status?: string; accountId?: string }) {
    return this.db.withTenantTx(ctx, async (tx) => {
      const rs = await rows<{ id: string; channel_account_id: string; name: string; language: string; category: string; status: string; components: unknown; external_id: string | null; submitted_at: string | null; status_reason: string | null }>(tx, sql`
        select t.* from channel_template t join channel_account a on a.id = t.channel_account_id
        where a.deleted_at is null ${q.channel ? sql`and a.kind = ${q.channel}` : sql``} ${q.status ? sql`and t.status = ${q.status}` : sql``} ${q.accountId ? sql`and t.channel_account_id = ${q.accountId}` : sql``}
        order by t.name, t.language`);
      return rs.map((t) => ({ id: t.id, channelAccountId: t.channel_account_id, name: t.name, language: t.language, category: t.category, status: t.status, components: t.components, submitted: !!t.external_id || !!t.submitted_at, submittedAt: t.submitted_at ? toIso(t.submitted_at) : null, reason: t.status_reason }));
    });
  }

  // ---- submitting templates to the provider ------------------------------------------------------------------------

  /** Sends one template to the provider. Meta's own message is passed on when it refuses, and kept on the row. */
  private async submitOne(ctx: RequestContext, templateId: string): Promise<{ id: string; name: string; language: string; accountId: string; status: string; externalId: string }> {
    const t = await this.db.withTenantTx(ctx, (tx) => row<{ id: string; channel_account_id: string; name: string; language: string; category: string; status: string; components: unknown }>(tx, sql`
      select t.* from channel_template t join channel_account a on a.id = t.channel_account_id where t.id = ${templateId} and a.deleted_at is null`));
    if (!t) throw notFound('Template not found');
    const acct = await this.db.withTenantTx(ctx, (tx) => this.rowOf(tx, t.channel_account_id));
    const driver = this.drivers.require(acct.kind, acct.provider);
    if (!driver.submitTemplate) throw badRequest(`${acct.provider} cannot submit templates from Kasuwa`);
    let res;
    try {
      res = await driver.submitTemplate(this.toDriverAccount(acct), { name: t.name, language: t.language, category: t.category, components: t.components });
    } catch (e) {
      if (e instanceof ChannelSendError) {
        await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`update channel_template set status_reason = ${e.message}, updated_at = now() where id = ${t.id}`));
        throw unprocessable(e.message);
      }
      throw e;
    }
    const status = ['PENDING', 'APPROVED', 'REJECTED', 'PAUSED', 'DISABLED'].includes(res.status) ? res.status : 'PENDING';
    await this.db.withTenantTx(ctx, async (tx) => {
      await tx.execute(sql`update channel_template set external_id = ${res.externalId}, status = ${status}, submitted_at = now(), status_reason = null, updated_at = now() where id = ${t.id}`);
      await emitEvent(tx, ctx, 'admin.channel_template.submitted', { name: t.name, language: t.language, channelAccountId: t.channel_account_id, externalId: res.externalId, status }, t.id);
    });
    return { id: t.id, name: t.name, language: t.language, accountId: t.channel_account_id, status, externalId: res.externalId };
  }

  /** Creates the template with the provider for approval. Needs channel management rights. */
  async submitTemplate(ctx: RequestContext, templateId: string) {
    this.perms.assertFlag(ctx, PermissionFlag.CHANNELS_MANAGE);
    return this.submitOne(ctx, templateId);
  }

  /** Lists the standard Kasuwa templates (invoice reminder, notification) against each active WhatsApp number, unsubmitted. */
  async addStandardTemplates(ctx: RequestContext): Promise<void> {
    this.perms.assertFlag(ctx, PermissionFlag.CHANNELS_MANAGE);
    await this.db.withTenantTx(ctx, (tx) => ensureStandardTemplates(tx, ctx.tenantId));
  }

  /** Submits every language of a standard template (for example `invoice_reminder`) that is not submitted yet, on each active WhatsApp number. */
  async submitStandard(ctx: RequestContext, name: string) {
    this.perms.assertFlag(ctx, PermissionFlag.CHANNELS_MANAGE);
    await this.db.withTenantTx(ctx, (tx) => ensureStandardTemplates(tx, ctx.tenantId, [name]));
    const todo = await this.db.withTenantTx(ctx, (tx) => rows<{ id: string; language: string; channel_account_id: string }>(tx, sql`
      select t.id, t.language, t.channel_account_id from channel_template t join channel_account a on a.id = t.channel_account_id
      where t.name = ${name} and a.kind = 'WHATSAPP' and a.status = 'ACTIVE' and a.deleted_at is null and t.external_id is null and t.status in ('PENDING', 'REJECTED') order by t.language`));
    if (!todo.length) {
      const any = await this.db.withTenantTx(ctx, (tx) => row(tx, sql`select 1 from channel_account where kind = 'WHATSAPP' and status = 'ACTIVE' and deleted_at is null`));
      if (!any) throw unprocessable('Connect a WhatsApp number first');
    }
    const results: { id: string; language: string; accountId: string; ok: boolean; status?: string; error?: string }[] = [];
    for (const t of todo) {
      try {
        const r = await this.submitOne(ctx, t.id);
        results.push({ id: t.id, language: t.language, accountId: t.channel_account_id, ok: true, status: r.status });
      } catch (e) {
        results.push({ id: t.id, language: t.language, accountId: t.channel_account_id, ok: false, error: (e as Error).message });
      }
    }
    return results;
  }
}
