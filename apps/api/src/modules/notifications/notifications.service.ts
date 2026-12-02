import { Inject, Injectable, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, row, rows } from '../../core/db/db.service';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { isQuietNow, type QuietSettings } from './quiet-hours';

export const NOTIFICATION_CHANNELS = ['in_app', 'web_push', 'email', 'whatsapp'] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];

/** Out-of-band delivery. Web push is implemented here; email is provided by S6 (messaging) when merged. */
export const PUSH_SENDER = Symbol('PUSH_SENDER');
export const PRESENCE_STORE = Symbol('PRESENCE_STORE');
export const EMAIL_CHANNEL = Symbol('EMAIL_CHANNEL');
export const WHATSAPP_CHANNEL = Symbol('WHATSAPP_CHANNEL');

export type PushPayload = { title: string; body: string; link?: string | null; tag?: string };
export type PushSubscriptionRow = { id: string; endpoint: string; p256dh: string; auth: string };
export type PushSender = {
  /** Returns the ids of subscriptions that are gone and should be deleted. */
  send(subs: PushSubscriptionRow[], payload: PushPayload): Promise<string[]>;
};
/** Tracks which members have a browser tab open, so we do not push to someone who is looking at the app. */
export type PresenceStore = {
  isActive(tenantId: string, memberId: string): Promise<boolean>;
  heartbeat(tenantId: string, memberId: string): Promise<void>;
};
export type EmailChannel = { send(tenantId: string, memberId: string, n: { title: string; body: string; link?: string | null }): Promise<void> };

/** Sends a notification to a member's own WhatsApp number. Best effort: a member without a number or a channel is skipped. */
export type WhatsappChannel = { send(tenantId: string, memberId: string, n: { title: string; body: string; link?: string | null }): Promise<void> };

export type NotifyInput = {
  /** One or more `tenant_member.id`. Duplicates and `skipMemberId` are dropped. */
  memberIds: string[];
  /** Dotted type, e.g. `mention`, `task.reminder`, `task.assigned`. Other streams define their own. */
  type: string;
  title: string;
  body?: string;
  link?: string | null;
  data?: Record<string, unknown>;
  /** Usually the actor, so people are not notified about their own actions. */
  skipMemberId?: string | null;
};

export type NotificationRow = {
  id: string; type: string; title: string; body: string; link: string | null; data: Record<string, unknown>; readAt: string | null; createdAt: string;
};
type DbRow = { id: string; type: string; title: string; body: string; link: string | null; data: Record<string, unknown>; read_at: string | null; created_at: string };
const toRow = (r: DbRow): NotificationRow => ({ id: r.id, type: r.type, title: r.title, body: r.body, link: r.link, data: r.data, readAt: r.read_at, createdAt: r.created_at });

/** Defaults when a member has not set a preference for (type, channel). */
export const DEFAULT_CHANNEL_ENABLED: Record<NotificationChannel, boolean> = { in_app: true, web_push: true, email: false, whatsapp: false };

/** Types that start with more channels on than the general default. A member's own preference still wins. */
export const TYPE_CHANNEL_DEFAULTS: Record<string, Partial<Record<NotificationChannel, boolean>>> = {
  'forecast.lock_reminder': { email: true, whatsapp: true },
  'ai.limit_warning': { email: true },
  'ai.limit_reached': { email: true },
};

@Injectable()
export class NotificationService {
  constructor(
    private readonly dbs: DbService,
    @Optional() @Inject(PUSH_SENDER) private readonly push?: PushSender,
    @Optional() @Inject(PRESENCE_STORE) private readonly presence?: PresenceStore,
    @Optional() @Inject(EMAIL_CHANNEL) private readonly email?: EmailChannel,
    @Optional() @Inject(WHATSAPP_CHANNEL) private readonly whatsapp?: WhatsappChannel,
  ) {}

  /**
   * The API every stream calls. Creates the in-app notification and fans out to the channels each member enabled.
   * Never throws for delivery problems: a failed push must not break the caller's transaction-adjacent flow.
   */
  async notify(tenantId: string, input: NotifyInput): Promise<NotificationRow[]> {
    const ctx = systemContext(tenantId);
    const targets = [...new Set(input.memberIds)].filter((m) => m && m !== input.skipMemberId);
    const created: NotificationRow[] = [];
    for (const memberId of targets) {
      const prefs = await this.channelPrefs(ctx, memberId, input.type);
      if (prefs.in_app) {
        const r = await this.dbs.withTenantTx(ctx, (tx) => row<DbRow>(tx, sql`
          insert into notification (tenant_id, member_id, type, title, body, link, data)
          values (${tenantId}, ${memberId}, ${input.type}, ${input.title}, ${input.body ?? ''}, ${input.link ?? null}, ${JSON.stringify(input.data ?? {})}::jsonb)
          returning *`));
        created.push(toRow(r!));
      }
      await this.deliverExternal(ctx, memberId, prefs, input).catch(() => undefined);
    }
    return created;
  }

  /** The member's quiet-hours setting and time zone (stored on the user), or null when they have none. */
  private async quietFor(ctx: RequestContext, memberId: string) {
    const r = await this.dbs.withTenantTx(ctx, (tx) => row<{ preferences: { notifications?: { quiet?: QuietSettings } } | null; time_zone: string }>(tx, sql`
      select u.preferences, u.time_zone from tenant_member m join "user" u on u.id = m.user_id where m.id = ${memberId} and m.tenant_id = ${ctx.tenantId}`));
    return r?.preferences?.notifications?.quiet?.on ? { quiet: r.preferences.notifications.quiet, timeZone: r.time_zone } : null;
  }

  private async deliverExternal(ctx: RequestContext, memberId: string, prefs: Record<NotificationChannel, boolean>, input: NotifyInput): Promise<void> {
    // Quiet hours hold back push and WhatsApp only; the in-app notification was already created and email is unaffected.
    if (prefs.web_push || prefs.whatsapp) {
      const q = await this.quietFor(ctx, memberId);
      if (q && isQuietNow(q.quiet, q.timeZone, input.type)) prefs = { ...prefs, web_push: false, whatsapp: false };
    }
    if (prefs.web_push && this.push) {
      const active = this.presence ? await this.presence.isActive(ctx.tenantId, memberId) : false;
      if (!active) {
        const subs = await this.dbs.withTenantTx(ctx, (tx) => rows<PushSubscriptionRow>(tx, sql`
          select id, endpoint, p256dh, auth from push_subscription where member_id = ${memberId}`));
        if (subs.length) {
          const dead = await this.push.send(subs, { title: input.title, body: input.body ?? '', link: input.link, tag: input.type });
          if (dead.length) {
            await this.dbs.withTenantTx(ctx, (tx) => tx.execute(sql`delete from push_subscription where id = any(${sql.raw(`'{${dead.join(',')}}'::uuid[]`)})`));
          }
        }
      }
    }
    const text = { title: input.title, body: input.body ?? '', link: input.link };
    // Each channel is isolated: WhatsApp being down must not stop the email.
    if (prefs.email && this.email) await this.email.send(ctx.tenantId, memberId, text).catch(() => undefined);
    if (prefs.whatsapp && this.whatsapp) await this.whatsapp.send(ctx.tenantId, memberId, text).catch(() => undefined);
  }

  async channelPrefs(ctx: RequestContext, memberId: string, type: string): Promise<Record<NotificationChannel, boolean>> {
    const found = await this.dbs.withTenantTx(ctx, (tx) => rows<{ type: string; channel: NotificationChannel; enabled: boolean }>(tx, sql`
      select type, channel, enabled from notification_preference where member_id = ${memberId} and type in (${type}, '*')`));
    const out = { ...DEFAULT_CHANNEL_ENABLED, ...TYPE_CHANNEL_DEFAULTS[type] };
    // A wildcard row applies first; the type-specific row overrides it.
    for (const pass of ['*', type]) for (const f of found) if (f.type === pass) out[f.channel] = f.enabled;
    return out;
  }

  async list(ctx: RequestContext, opts: { unreadOnly?: boolean; limit?: number; before?: string } = {}): Promise<NotificationRow[]> {
    const limit = Math.min(opts.limit ?? 30, 100);
    return (await this.dbs.withTenantTx(ctx, (tx) => rows<DbRow>(tx, sql`
      select * from notification where member_id = ${ctx.memberId}
        and (${!opts.unreadOnly} or read_at is null)
        and (${opts.before ?? null}::timestamptz is null or created_at < ${opts.before ?? null}::timestamptz)
      order by created_at desc, id desc limit ${limit}`))).map(toRow);
  }

  async unreadCount(ctx: RequestContext): Promise<number> {
    const r = await this.dbs.withTenantTx(ctx, (tx) => row<{ n: string }>(tx, sql`
      select count(*)::text as n from notification where member_id = ${ctx.memberId} and read_at is null`));
    return Number(r!.n);
  }

  async markRead(ctx: RequestContext, ids: string[]): Promise<number> {
    if (!ids.length) return 0;
    const r = await this.dbs.withTenantTx(ctx, (tx) => tx.execute(sql`
      update notification set read_at = now() where member_id = ${ctx.memberId} and read_at is null
        and id = any(${sql.raw(`'{${ids.filter((i) => /^[0-9a-f-]{36}$/i.test(i)).join(',')}}'::uuid[]`)})`));
    return r.rowCount ?? 0;
  }

  async markAllRead(ctx: RequestContext): Promise<number> {
    const r = await this.dbs.withTenantTx(ctx, (tx) => tx.execute(sql`
      update notification set read_at = now() where member_id = ${ctx.memberId} and read_at is null`));
    return r.rowCount ?? 0;
  }

  async getPreferences(ctx: RequestContext): Promise<{ type: string; channel: NotificationChannel; enabled: boolean }[]> {
    return this.dbs.withTenantTx(ctx, (tx) => rows(tx, sql`
      select type, channel, enabled from notification_preference where member_id = ${ctx.memberId} order by type, channel`));
  }

  /** `type` may be `*` to set a default for every type. */
  async setPreference(ctx: RequestContext, type: string, channel: NotificationChannel, enabled: boolean): Promise<void> {
    await this.dbs.withTenantTx(ctx, (tx) => tx.execute(sql`
      insert into notification_preference (tenant_id, member_id, type, channel, enabled)
      values (${ctx.tenantId}, ${ctx.memberId}, ${type}, ${channel}, ${enabled})
      on conflict (member_id, type, channel) do update set enabled = excluded.enabled`));
  }

  async subscribePush(ctx: RequestContext, sub: { endpoint: string; keys: { p256dh: string; auth: string } }, userAgent?: string): Promise<void> {
    await this.dbs.withTenantTx(ctx, (tx) => tx.execute(sql`
      insert into push_subscription (tenant_id, member_id, endpoint, p256dh, auth, user_agent)
      values (${ctx.tenantId}, ${ctx.memberId}, ${sub.endpoint}, ${sub.keys.p256dh}, ${sub.keys.auth}, ${userAgent ?? null})
      on conflict (member_id, endpoint) do update set p256dh = excluded.p256dh, auth = excluded.auth`));
  }

  async unsubscribePush(ctx: RequestContext, endpoint: string): Promise<void> {
    await this.dbs.withTenantTx(ctx, (tx) => tx.execute(sql`delete from push_subscription where member_id = ${ctx.memberId} and endpoint = ${endpoint}`));
  }

  async heartbeat(ctx: RequestContext): Promise<void> {
    if (ctx.memberId) await this.presence?.heartbeat(ctx.tenantId, ctx.memberId);
  }
}
