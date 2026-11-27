import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, row } from '../../core/db/db.service';
import { OutboxService } from '../../core/events/outbox.service';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { ChatbotsService } from '../chatbots/chatbots.service';
import { ConversationsService, type ConvRow, type MsgRow } from '../inbox/conversations.service';
import { FilesService } from '../files/files.service';
import { RoutingService } from '../routing/routing.service';
import { ChannelAccountsService } from './accounts.service';
import { LEAD_PORT, leadFallback, type LeadPort } from './ports';
import { normalizePhone } from './phone';
import type { ChannelDriver, ChannelKind, DriverAccount, InboundEvent, RawWebhook } from './spi';

type AccRow = { id: string; tenant_id: string; kind: ChannelKind; provider: string; identifier: string | null; credentials_enc: string | null; config: Record<string, unknown>; programme_id: string | null };

export type WebhookResult = { status: number; contentType: string; body: string; /** Work continuing after the provider has been answered. Tests await it; the controller does not. */ after?: Promise<void> };

const STATUS_RANK: Record<string, number> = { QUEUED: 0, SENT: 1, DELIVERED: 2, READ: 3 };

type Received = { convId: string; messageId: string; created: boolean };

@Injectable()
export class InboundService {
  private readonly log = new Logger(InboundService.name);
  constructor(
    private readonly db: DbService,
    private readonly accounts: ChannelAccountsService,
    private readonly convs: ConversationsService,
    private readonly outbox: OutboxService,
    private readonly routing: RoutingService,
    private readonly bots: ChatbotsService,
    private readonly files: FilesService,
    @Optional() @Inject(LEAD_PORT) private readonly lead?: LeadPort,
  ) {}

  /** Provider webhook entry point. The URL token picks the account; the driver authenticates the request. */
  async handleWebhook(token: string, req: RawWebhook): Promise<WebhookResult> {
    const hit = await this.db.withGlobalTx((tx) => row<{ id: string; tenant_id: string }>(tx, sql`select * from kasuwa_channel_by_token(${token})`));
    if (!hit) return { status: 404, contentType: 'text/plain', body: 'unknown channel' };
    const ctx = systemContext(hit.tenant_id);
    const acct = await this.db.withTenantTx(ctx, (tx) => row<AccRow>(tx, sql`select * from channel_account where id = ${hit.id}`));
    if (!acct) return { status: 404, contentType: 'text/plain', body: 'unknown channel' };
    const driver = this.accounts.drivers.get(acct.kind, acct.provider);
    if (!driver) return { status: 404, contentType: 'text/plain', body: 'unknown provider' };
    const da = this.accounts.toDriverAccount(acct);

    if (req.method === 'GET') {
      const h = driver.handshake?.(req, da);
      if (h === 'forbidden') return { status: 403, contentType: 'text/plain', body: 'forbidden' };
      return h === null || h === undefined ? { status: 200, contentType: 'text/plain', body: 'ok' } : { status: 200, contentType: 'text/plain', body: h };
    }
    if (!driver.verify(req, da)) return { status: 401, contentType: 'text/plain', body: 'invalid signature' };

    let events: InboundEvent[];
    try {
      events = driver.parse(req, da);
    } catch (e) {
      this.log.warn(`unparseable ${acct.provider} webhook: ${(e as Error).message}`);
      return { status: 400, contentType: 'text/plain', body: 'bad payload' };
    }
    const ack = driver.ack?.() ?? { contentType: 'text/plain', body: 'ok' };
    const pending: { r: Received; acct: AccRow }[] = [];
    for (const ev of events) {
      try {
        const target = await this.accountFor(ctx, acct, ev);
        const r = await this.apply(ctx, target, driver, ev);
        if (r) pending.push({ r, acct: target });
      } catch (e) {
        this.log.error(`failed to apply ${ev.kind} event: ${(e as Error).message}`);
      }
    }
    const after = (async () => {
      for (const p of pending) await this.afterInbound(ctx, p.r, p.acct, driver).catch((e: Error) => this.log.error(`post-processing failed: ${e.message}`));
    })();
    return { status: 200, ...ack, after };
  }

  /** One WhatsApp webhook URL can carry several numbers: pick the account whose identifier the event names. */
  private async accountFor(ctx: RequestContext, acct: AccRow, ev: InboundEvent): Promise<AccRow> {
    const id = 'account' in ev ? ev.account : undefined;
    if (!id || id === acct.identifier) return acct;
    const other = await this.db.withTenantTx(ctx, (tx) => row<AccRow>(tx, sql`select * from channel_account where kind = ${acct.kind} and identifier = ${id} and deleted_at is null and status = 'ACTIVE'`));
    return other ?? acct;
  }

  async apply(ctx: RequestContext, acct: AccRow, driver: ChannelDriver, ev: InboundEvent): Promise<Omit<Received, 'acct'> | null> {
    if (ev.kind === 'message') return this.receive(ctx, acct, ev);
    if (ev.kind === 'status') {
      await this.updateStatus(ctx, acct, ev);
      return null;
    }
    if (ev.kind === 'template') {
      await this.db.withTenantTx(ctx, (tx) => this.accounts.upsertTemplate(tx, ctx.tenantId, acct.id, { name: ev.name, language: ev.language, status: ev.status, category: ev.category }));
      return null;
    }
    if (ev.kind === 'quality') {
      await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`update channel_account set quality_rating = ${ev.rating}, updated_at = now() where id = ${acct.id}`));
    }
    void driver;
    return null;
  }

  /** Normalises the sender into the thread key: E.164 for phone channels, the raw handle otherwise. */
  private keyOf(channel: ChannelKind, from: string): string {
    return channel === 'SMS' || channel === 'WHATSAPP' ? (normalizePhone(from) ?? from) : from;
  }

  async receive(ctx: RequestContext, acct: AccRow, ev: Extract<InboundEvent, { kind: 'message' }>): Promise<Omit<Received, 'acct'> | null> {
    const key = this.keyOf(acct.kind, ev.from);
    const out = await this.db.withTenantTx(ctx, async (tx) => {
      const dup = await row<{ id: string }>(tx, sql`select id from chat_message where channel_account_id = ${acct.id} and external_id = ${ev.externalId} and direction = 'IN'`);
      if (dup) return null;
      const { conv, created } = await this.convs.findOrCreate(tx, ctx, { channel: acct.kind, accountId: acct.id, programmeId: acct.programme_id, address: key, key, name: ev.fromName });
      const media = ev.media?.length ? ev.media : null;
      const kind = ev.reply ? 'INTERACTIVE' : media ? 'MEDIA' : 'TEXT';
      const msg = await this.convs.insertMessage(tx, ctx, conv, { direction: 'IN', senderType: 'CONTACT', kind, body: ev.text ?? null, externalId: ev.externalId, status: 'RECEIVED', media, interactive: ev.reply ? { reply: ev.reply } : null, sentAt: ev.at });
      const now = new Date();
      const at = new Date(ev.at);
      const inboundAt = Number.isNaN(at.getTime()) || at > now ? now : at;
      const next = conv.first_responded_at && conv.assignee_id ? await this.convs.dueAt(ctx, tx, conv.queue_id, 'next', now) : null;
      await tx.execute(sql`update conversation set last_message_at = ${now.toISOString()}, last_inbound_at = ${inboundAt.toISOString()}, last_message_preview = ${(ev.text ?? (media ? '[attachment]' : '')).slice(0, 140)},
          unread_count = unread_count + 1, status = 'OPEN', snoozed_until = null, updated_at = now(),
          next_response_due_at = case when ${!!next} then ${next?.toISOString() ?? null}::timestamptz else next_response_due_at end,
          sla_breached = case when ${!!next} then false else sla_breached end where id = ${conv.id}`);
      const c2 = (await row<ConvRow>(tx, sql`select * from conversation where id = ${conv.id}`))!;
      await this.convs.timelineMessage(tx, ctx, c2, 'message.received', msg);
      await this.outbox.emit(tx, ctx, {
        type: 'message.received', object: 'chatMessage', recordId: msg.id,
        payload: { conversationId: c2.id, messageId: msg.id, channel: acct.kind, channelAccountId: acct.id, from: key, text: ev.text ?? '', personId: c2.person_id, isNewConversation: created, programmeId: c2.programme_id },
      });
      return { convId: c2.id, messageId: msg.id, created, conv: c2 };
    });
    if (!out) return null;
    await this.convs.publish(ctx, out.conv, 'message', { messageId: out.messageId, direction: 'IN', created: out.created });
    return { convId: out.convId, messageId: out.messageId, created: out.created };
  }

  private async updateStatus(ctx: RequestContext, acct: AccRow, ev: Extract<InboundEvent, { kind: 'status' }>): Promise<void> {
    const m = await this.db.withTenantTx(ctx, async (tx) => {
      const cur = await row<MsgRow & { programme_id: string | null }>(tx, sql`select * from chat_message where channel_account_id = ${acct.id} and external_id = ${ev.externalId} and direction = 'OUT'`);
      if (!cur) return null;
      // Statuses can arrive out of order (read before delivered): never move backwards.
      if (ev.status !== 'FAILED' && (STATUS_RANK[ev.status] ?? 0) <= (STATUS_RANK[cur.status] ?? 0)) return null;
      await tx.execute(sql`update chat_message set status = ${ev.status}, error = ${ev.status === 'FAILED' ? (ev.error ?? 'failed') : cur.error},
          delivered_at = case when ${ev.status === 'DELIVERED' || ev.status === 'READ'} then coalesce(delivered_at, ${ev.at}::timestamptz) else delivered_at end,
          read_at = case when ${ev.status === 'READ'} then ${ev.at}::timestamptz else read_at end, updated_at = now() where id = ${cur.id}`);
      await this.outbox.emit(tx, ctx, { type: 'message.status', object: 'chatMessage', recordId: cur.id, payload: { conversationId: cur.conversation_id, status: ev.status, error: ev.error ?? null, programmeId: cur.programme_id } });
      return cur;
    });
    if (m) await this.convs.publish(ctx, { id: m.conversation_id, programme_id: (m as { programme_id: string | null }).programme_id }, 'message.status', { messageId: m.id, status: ev.status });
  }

  /** After the provider has its 200: media download, contact/lead capture, chatbot or routing. */
  async afterInbound(ctx: RequestContext, r: Received, acct: AccRow, driver: ChannelDriver): Promise<void> {
    await this.attachMedia(ctx, r.messageId, acct, driver);
    let conv = await this.db.withTenantTx(ctx, async (tx) => this.convs.rowOf(tx, r.convId));
    const msg = await this.db.withTenantTx(ctx, (tx) => row<MsgRow>(tx, sql`select * from chat_message where id = ${r.messageId}`));
    if (!conv.person_id && r.created) {
      const found = await (this.lead ?? leadFallback).captureLead(ctx, { phone: acct.kind === 'SMS' || acct.kind === 'WHATSAPP' ? (conv.contact_address ?? undefined) : undefined, email: conv.contact_address?.includes('@') ? conv.contact_address : undefined, name: conv.subject, message: msg?.body ?? undefined, channel: acct.kind.toLowerCase(), programmeId: conv.programme_id }, 'inbox');
      if (found?.personId || found?.leadId) {
        await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`update conversation set person_id = coalesce(${found.personId ?? null}, person_id), lead_id = coalesce(${found.leadId ?? null}, lead_id) where id = ${conv.id}`));
        conv = await this.db.withTenantTx(ctx, (tx) => this.convs.rowOf(tx, r.convId));
      }
    }
    if (conv.status === 'DONE') return;
    if (msg && (await this.bots.handleInbound(ctx, conv, msg, acct.id))) return;
    if (!conv.assignee_id) await this.routing.route(ctx, conv.id);
  }

  private async attachMedia(ctx: RequestContext, messageId: string, acct: AccRow, driver: ChannelDriver): Promise<void> {
    const m = await this.db.withTenantTx(ctx, (tx) => row<{ media: { id?: string; url?: string; mimeType?: string; filename?: string; caption?: string; fileId?: string }[] | null }>(tx, sql`select media from chat_message where id = ${messageId}`));
    if (!m?.media?.length || !driver.downloadMedia) return;
    const da: DriverAccount = this.accounts.toDriverAccount(acct);
    const out: { id?: string; url?: string; mimeType?: string; filename?: string; caption?: string; fileId?: string; size?: number }[] = [];
    for (const item of m.media) {
      try {
        const dl = await driver.downloadMedia(da, item);
        const f = await this.files.upload(ctx, { name: item.filename ?? `attachment-${messageId.slice(0, 8)}`, mimeType: dl.mimeType, data: dl.data, target: { object: 'chatMessage', id: messageId } });
        out.push({ ...item, fileId: f.id, mimeType: dl.mimeType, size: dl.data.length });
      } catch (e) {
        this.log.warn(`media download failed: ${(e as Error).message}`);
        out.push(item);
      }
    }
    await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`update chat_message set media = ${JSON.stringify(out)}::jsonb where id = ${messageId}`));
  }

  /** Test and workflow helper: feeds a normalised event as if a provider had sent it. */
  async ingest(ctx: RequestContext, accountId: string, ev: InboundEvent): Promise<void> {
    const acct = await this.db.withTenantTx(ctx, (tx) => row<AccRow>(tx, sql`select * from channel_account where id = ${accountId}`));
    if (!acct) return;
    const driver = this.accounts.drivers.require(acct.kind, acct.provider);
    const r = await this.apply(ctx, acct, driver, ev);
    if (r) await this.afterInbound(ctx, { ...r }, acct, driver);
  }
}

