import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { PUBLIC_BASE_URL } from '../mail-common/tokens';
import { sql } from 'drizzle-orm';
import { DbService, row, rows } from '../../core/db/db.service';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { type AccountRow } from '../connected-accounts/accounts.service';
import { DriverFactory } from './sync/driver-factory';
import { SyncService } from './sync/sync.service';

/** Gmail Pub/Sub and Graph change-notification webhooks, plus watch/subscription renewal. */
@Injectable()
export class PushService {
  private readonly log = new Logger(PushService.name);

  constructor(
    private readonly db: DbService,
    private readonly factory: DriverFactory,
    private readonly sync: SyncService,
    @Optional() @Inject(PUBLIC_BASE_URL) private readonly webhookBase: string = process.env.PUBLIC_BASE_URL ?? 'http://localhost:4100',
  ) {}

  private async load(ctx: RequestContext, channelId: string): Promise<{ account: AccountRow; handle: string } | undefined> {
    return this.db.withTenantTx(ctx, async (tx) => {
      const ch = await row<{ connected_account_id: string; handle: string }>(tx, sql`select connected_account_id, handle from message_channel where id = ${channelId} and tenant_id = ${ctx.tenantId}`);
      const account = ch ? await row<AccountRow>(tx, sql`select * from connected_account where id = ${ch.connected_account_id}`) : undefined;
      return ch && account ? { account, handle: ch.handle } : undefined;
    });
  }

  /** Registers the provider push channel (no-op for providers without push). */
  async subscribe(ctx: RequestContext, channelId: string): Promise<{ subscribed: boolean }> {
    const l = await this.load(ctx, channelId);
    if (!l || (l.account.provider !== 'google' && l.account.provider !== 'microsoft')) return { subscribed: false };
    const driver = this.factory.mail(ctx, l.account);
    const sub = await driver.subscribe?.(`${this.webhookBase}/api/v1/webhooks/mail/graph?secret=${encodeURIComponent(process.env.MAIL_WEBHOOK_SECRET ?? '')}`);
    if (!sub) return { subscribed: false };
    await this.store(ctx, channelId, l.account.provider === 'google' ? 'gmail' : 'graph', l.account.provider === 'google' ? l.handle.toLowerCase() : sub.id, sub);
    return { subscribed: true };
  }

  private async store(ctx: RequestContext, channelId: string, kind: 'gmail' | 'graph', key: string, sub: { id: string; expiresAt: Date }): Promise<void> {
    await this.db.withTenantTx(ctx, async (tx) => {
      await tx.execute(sql`update message_channel set push_subscription_id = ${sub.id}, push_expires_at = ${sub.expiresAt.toISOString()} where id = ${channelId}`);
      await tx.execute(sql`insert into push_route (kind, key, tenant_id, channel_id) values (${kind}, ${key}, ${ctx.tenantId}, ${channelId}) on conflict (kind, key) do update set channel_id = excluded.channel_id, tenant_id = excluded.tenant_id`);
    });
  }

  /** Cron: renews subscriptions that expire within 24h. One failure never blocks the rest. */
  async renewDue(tenantId: string): Promise<{ renewed: number; failed: number }> {
    const ctx = systemContext(tenantId);
    const due = await this.db.withTenantTx(ctx, (tx) =>
      rows<{ id: string; push_subscription_id: string }>(tx, sql`select id, push_subscription_id from message_channel where tenant_id = ${tenantId} and push_subscription_id is not null and push_expires_at < now() + interval '24 hours'`),
    );
    let renewed = 0;
    let failed = 0;
    for (const d of due) {
      try {
        const l = await this.load(ctx, d.id);
        if (!l) continue;
        const driver = this.factory.mail(ctx, l.account);
        const sub = await driver.renewSubscription?.(d.push_subscription_id);
        if (!sub) continue;
        await this.store(ctx, d.id, l.account.provider === 'google' ? 'gmail' : 'graph', l.account.provider === 'google' ? l.handle.toLowerCase() : sub.id, sub);
        renewed++;
      } catch (e) {
        failed++;
        this.log.warn(`push renewal failed for channel ${d.id}: ${(e as Error).message}`);
      }
    }
    return { renewed, failed };
  }

  private async route(kind: 'gmail' | 'graph', key: string): Promise<{ tenant_id: string; channel_id: string } | undefined> {
    return row<{ tenant_id: string; channel_id: string }>(this.db.ownerDb, sql`select tenant_id, channel_id from push_route where kind = ${kind} and key = ${key}`);
  }

  /** Gmail Pub/Sub push body: `{ message: { data: base64('{"emailAddress","historyId"}') } }`. */
  async handleGmail(body: unknown): Promise<{ synced: boolean }> {
    const data = (body as { message?: { data?: string } })?.message?.data;
    if (!data) return { synced: false };
    const { emailAddress } = JSON.parse(Buffer.from(data, 'base64').toString('utf8')) as { emailAddress?: string };
    const r = emailAddress ? await this.route('gmail', emailAddress.toLowerCase()) : undefined;
    if (!r) return { synced: false };
    await this.sync.syncChannel(systemContext(r.tenant_id), r.channel_id);
    return { synced: true };
  }

  /** Graph change notifications: `{ value: [{ subscriptionId, clientState, ... }] }`. */
  async handleGraph(body: unknown): Promise<{ synced: number }> {
    const items = (body as { value?: { subscriptionId?: string }[] })?.value ?? [];
    let synced = 0;
    for (const n of items) {
      const r = n.subscriptionId ? await this.route('graph', n.subscriptionId) : undefined;
      if (!r) continue;
      await this.sync.syncChannel(systemContext(r.tenant_id), r.channel_id);
      synced++;
    }
    return { synced };
  }
}
