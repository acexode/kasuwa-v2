import { Inject, Injectable, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DbService, row, rows, toIso, type Tx } from '../../core/db/db.service';
import { OutboxService } from '../../core/events/outbox.service';
import { notFound } from '../../core/http/problem';
import { PermissionService } from '../../core/permissions/permission.service';
import { RecordsService } from '../../core/records/records.service';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { TimelineActivityService } from '../timeline/timeline.service';
import { BUSINESS_HOURS_PORT, businessHoursFallback, type BusinessHoursPort } from '../channels/ports';
import { phoneKey } from '../channels/phone';
import type { ChannelKind } from '../channels/spi';
import { InboxEvents } from './inbox-events';

export type ConvRow = {
  id: string; tenant_id: string; programme_id: string | null; subject: string; channel: ChannelKind; channel_account_id: string | null; contact_address: string | null;
  person_id: string | null; lead_id: string | null; status: 'OPEN' | 'SNOOZED' | 'DONE'; assignee_id: string | null; queue_id: string | null; handled_by: string; priority: string;
  language: string | null; snoozed_until: string | null; last_message_at: string | null; last_inbound_at: string | null; last_message_preview: string | null; unread_count: number;
  first_response_due_at: string | null; first_responded_at: string | null; next_response_due_at: string | null; sla_breached: boolean; queued_at: string | null;
  external_key: string | null; created_at: string; updated_at: string;
};

export type MsgRow = {
  id: string; conversation_id: string; direction: 'IN' | 'OUT' | 'INTERNAL'; sender_type: string; kind: string; body: string | null; channel_account_id: string | null; external_id: string | null;
  status: string; error: string | null; media: unknown; interactive: unknown; template_name: string | null; sender_member_id: string | null; mentions: unknown; cost: unknown;
  sent_at: string | null; delivered_at: string | null; read_at: string | null; created_at: string;
};

const iso = (v: string | null): string | null => (v ? toIso(v) : null);

export const presentConversation = (r: ConvRow & { person_name?: string | null; assignee_name?: string | null; queue_name?: string | null }) => ({
  id: r.id, subject: r.subject, channel: r.channel, channelAccountId: r.channel_account_id, contactAddress: r.contact_address, personId: r.person_id, personName: r.person_name ?? null,
  leadId: r.lead_id, status: r.status, assigneeId: r.assignee_id, assigneeName: r.assignee_name ?? null, queueId: r.queue_id, queueName: r.queue_name ?? null, handledBy: r.handled_by,
  priority: r.priority, language: r.language, snoozedUntil: iso(r.snoozed_until), lastMessageAt: iso(r.last_message_at), lastInboundAt: iso(r.last_inbound_at),
  lastMessagePreview: r.last_message_preview, unreadCount: r.unread_count, firstResponseDueAt: iso(r.first_response_due_at), firstRespondedAt: iso(r.first_responded_at),
  nextResponseDueAt: iso(r.next_response_due_at), slaBreached: r.sla_breached, queuedAt: iso(r.queued_at), programmeId: r.programme_id, createdAt: toIso(r.created_at),
  /** Free-form replies are allowed (WhatsApp/Messenger/Instagram: 24 h after the last inbound). Computed server side. */
});

export const presentMessage = (m: MsgRow) => ({
  id: m.id, conversationId: m.conversation_id, direction: m.direction, senderType: m.sender_type, kind: m.kind, body: m.body, channelAccountId: m.channel_account_id,
  externalId: m.external_id, status: m.status, error: m.error, media: m.media, interactive: m.interactive, templateName: m.template_name, senderMemberId: m.sender_member_id,
  mentions: m.mentions, cost: m.cost, sentAt: iso(m.sent_at), deliveredAt: iso(m.delivered_at), readAt: iso(m.read_at), createdAt: toIso(m.created_at),
});

export const SESSION_WINDOW_MS = 24 * 3600_000;

@Injectable()
export class ConversationsService {
  constructor(
    private readonly db: DbService,
    private readonly records: RecordsService,
    private readonly outbox: OutboxService,
    private readonly timeline: TimelineActivityService,
    private readonly perms: PermissionService,
    private readonly events: InboxEvents,
    @Optional() @Inject(BUSINESS_HOURS_PORT) private readonly hours: BusinessHoursPort = businessHoursFallback,
  ) {}

  /** Conversation and message rows are written with full record access (the caller was already authorised by the inbox service); the acting id is kept for audit (full access is keyed on the system actor type). */
  private elevated(ctx: RequestContext): RequestContext {
    return { ...systemContext(ctx.tenantId, { type: 'system', id: ctx.actor.id }), userId: ctx.userId, memberId: ctx.memberId, causation: ctx.causation };
  }

  private get businessHours(): BusinessHoursPort {
    return this.hours ?? businessHoursFallback;
  }

  async rowOf(tx: Tx, id: string): Promise<ConvRow> {
    if (!z.string().uuid().safeParse(id).success) throw notFound('Conversation not found');
    const r = await row<ConvRow>(tx, sql`select * from conversation where id = ${id} and deleted_at is null`);
    if (!r) throw notFound('Conversation not found');
    return r;
  }

  /** Loose match on the last 9 digits (phones) or the lower-cased address (emails). */
  async matchPerson(tx: Tx, address: string): Promise<string | null> {
    if (address.includes('@')) {
      const r = await row<{ id: string }>(tx, sql`select id from person where deleted_at is null and (lower(emails->>'primaryEmail') = lower(${address})
        or exists (select 1 from jsonb_array_elements_text(coalesce(emails->'additionalEmails','[]'::jsonb)) e where lower(e) = lower(${address}))) order by created_at limit 1`);
      return r?.id ?? null;
    }
    const key = phoneKey(address);
    if (key.length < 7) return null;
    const r = await row<{ id: string }>(tx, sql`select id from person where deleted_at is null and (
        right(regexp_replace(coalesce(phones->>'primaryPhoneNumber',''), '\\D', '', 'g'), 9) = ${key}
        or exists (select 1 from jsonb_array_elements(coalesce(phones->'additionalPhones','[]'::jsonb)) a where right(regexp_replace(coalesce(a->>'number',''), '\\D', '', 'g'), 9) = ${key}))
      order by created_at limit 1`);
    return r?.id ?? null;
  }

  /** The open (or snoozed) thread for this contact on this account, or a new one. A DONE thread is never reopened: a new one starts. */
  async findOrCreate(
    tx: Tx, ctx: RequestContext,
    a: { channel: ChannelKind; accountId: string | null; programmeId: string | null; address: string; key: string; name?: string | null; personId?: string | null; assigneeId?: string | null; subject?: string },
  ): Promise<{ conv: ConvRow; created: boolean }> {
    const existing = await row<ConvRow>(tx, sql`select * from conversation where channel_account_id is not distinct from ${a.accountId} and external_key = ${a.key} and status <> 'DONE' and deleted_at is null`);
    if (existing) return { conv: existing, created: false };
    const personId = a.personId !== undefined ? a.personId : await this.matchPerson(tx, a.address);
    const subjectName = a.name || a.address;
    const rec = await this.records.create(tx, this.elevated(ctx), 'conversation', {
      subject: a.subject ?? subjectName, channel: a.channel, channelAccountId: a.accountId, contactAddress: a.address, personId, status: 'OPEN',
      assigneeId: a.assigneeId ?? null, handledBy: a.assigneeId ? 'HUMAN' : 'UNASSIGNED', externalKey: a.key, programmeId: a.programmeId,
    });
    const conv = await this.rowOf(tx, String(rec.id));
    return { conv, created: true };
  }

  async insertMessage(
    tx: Tx, ctx: RequestContext, conv: ConvRow,
    m: { direction: 'IN' | 'OUT' | 'INTERNAL'; senderType: 'CONTACT' | 'AGENT' | 'BOT' | 'SYSTEM'; kind?: string; body?: string | null; externalId?: string | null; status: string; media?: unknown; interactive?: unknown;
         templateName?: string | null; senderMemberId?: string | null; mentions?: string[] | null; sentAt?: string | null },
  ): Promise<MsgRow> {
    const rec = await this.records.create(tx, this.elevated(ctx), 'chatMessage', {
      conversationId: conv.id, direction: m.direction, senderType: m.senderType, kind: m.kind ?? 'TEXT', body: m.body ?? null, channelAccountId: conv.channel_account_id, externalId: m.externalId ?? null,
      status: m.status, media: m.media ?? null, interactive: m.interactive ?? null, templateName: m.templateName ?? null, senderMemberId: m.senderMemberId ?? null, mentions: m.mentions ?? null,
      sentAt: m.sentAt ?? null, programmeId: conv.programme_id,
    });
    return (await row<MsgRow>(tx, sql`select * from chat_message where id = ${String(rec.id)}`))!;
  }

  /** First-response and next-response timers (BUSINESS_HOURS_PORT; plain elapsed time until W4-3 binds it). */
  async dueAt(ctx: RequestContext, tx: Tx, queueId: string | null, which: 'first' | 'next', from: Date): Promise<Date | null> {
    const q = queueId ? await row<{ f: number | null; n: number | null; cal: string | null }>(tx, sql`select first_response_minutes f, next_response_minutes n, business_calendar_id cal from routing_queue where id = ${queueId}`) : undefined;
    const minutes = which === 'first' ? q?.f : q?.n;
    if (!minutes) return null;
    return this.businessHours.addBusinessTime(ctx, from, minutes, q?.cal ?? null);
  }

  /** Writes one timeline line on the contact (and nothing when the conversation has no contact yet). */
  async timelineMessage(tx: Tx, ctx: RequestContext, conv: ConvRow, name: 'message.received' | 'message.sent', m: MsgRow): Promise<void> {
    if (!conv.person_id) return;
    await this.timeline.recordInTx(tx, ctx, {
      name, target: { object: 'person', id: conv.person_id }, linked: { object: 'conversation', id: conv.id, name: conv.subject }, programmeId: conv.programme_id,
      properties: { channel: conv.channel, preview: (m.body ?? '').slice(0, 140), conversationId: conv.id, messageId: m.id },
    });
  }

  async publish(ctx: Pick<RequestContext, 'tenantId'>, conv: Pick<ConvRow, 'id' | 'programme_id'>, type: 'message' | 'message.status' | 'conversation' | 'sla', data: Record<string, unknown> = {}): Promise<void> {
    await this.events.publish(ctx.tenantId, { type, conversationId: conv.id, programmeId: conv.programme_id, data });
  }

  // ---- reads for the inbox UI --------------------------------------------------------------------------------------

  async list(
    ctx: RequestContext,
    f: { filter?: string; status?: string; channel?: string; queueId?: string; q?: string; limit?: number; cursor?: string } = {},
  ) {
    await this.perms.assertObject(ctx, 'conversation', 'read');
    const limit = Math.min(Math.max(f.limit ?? 50, 1), 200);
    const me = ctx.memberId;
    return this.db.withTenantTx(ctx, async (tx) => {
      const where = [sql`c.deleted_at is null`];
      if (f.status) where.push(sql`c.status = ${f.status}`);
      if (f.channel) where.push(sql`c.channel = ${f.channel}`);
      if (f.queueId) where.push(sql`c.queue_id = ${f.queueId}`);
      if (f.filter === 'mine') where.push(sql`c.assignee_id = ${me}`);
      if (f.filter === 'unassigned') where.push(sql`c.assignee_id is null`);
      if (f.filter === 'mentions') where.push(sql`exists (select 1 from chat_message m where m.conversation_id = c.id and m.mentions ? ${me ?? ''}) `);
      if (f.filter === 'breached') where.push(sql`c.sla_breached`);
      if (f.q) where.push(sql`(c.subject ilike ${'%' + f.q + '%'} or c.last_message_preview ilike ${'%' + f.q + '%'} or c.contact_address ilike ${'%' + f.q + '%'})`);
      if (f.cursor) where.push(sql`c.last_message_at < ${Buffer.from(f.cursor, 'base64url').toString()}::timestamptz`);
      const rs = await rows<ConvRow & { person_name: string | null; assignee_name: string | null; queue_name: string | null }>(tx, sql`
        select c.*, nullif(trim(coalesce(p.name->>'firstName','') || ' ' || coalesce(p.name->>'lastName','')), '') as person_name, u.name as assignee_name, q.name as queue_name
        from conversation c left join person p on p.id = c.person_id left join tenant_member tm on tm.id = c.assignee_id left join "user" u on u.id = tm.user_id left join routing_queue q on q.id = c.queue_id
        where ${sql.join(where, sql` and `)} order by c.last_message_at desc nulls last, c.created_at desc limit ${limit + 1}`);
      const page = rs.slice(0, limit);
      const last = page.at(-1);
      return {
        data: page.map(presentConversation),
        pageInfo: { hasNextPage: rs.length > limit, endCursor: rs.length > limit && last?.last_message_at ? Buffer.from(toIso(last.last_message_at)).toString('base64url') : null },
      };
    });
  }

  async get(ctx: RequestContext, id: string) {
    await this.perms.assertObject(ctx, 'conversation', 'read');
    return this.db.withTenantTx(ctx, async (tx) => {
      const c = await this.rowOf(tx, id);
      const extra = await row<{ person_name: string | null; assignee_name: string | null; queue_name: string | null }>(tx, sql`
        select (select nullif(trim(coalesce(p.name->>'firstName','') || ' ' || coalesce(p.name->>'lastName','')), '') from person p where p.id = ${c.person_id}) as person_name,
               (select u.name from tenant_member tm join "user" u on u.id = tm.user_id where tm.id = ${c.assignee_id}) as assignee_name,
               (select name from routing_queue where id = ${c.queue_id}) as queue_name`);
      return { ...presentConversation({ ...c, ...extra }), windowOpen: this.windowOpen(c) };
    });
  }

  windowOpen(c: Pick<ConvRow, 'channel' | 'last_inbound_at'>): boolean {
    if (!['WHATSAPP', 'MESSENGER', 'INSTAGRAM'].includes(c.channel)) return true;
    return !!c.last_inbound_at && Date.now() - new Date(toIso(c.last_inbound_at)).getTime() < SESSION_WINDOW_MS;
  }

  async messages(ctx: RequestContext, id: string, q: { limit?: number; before?: string } = {}) {
    await this.perms.assertObject(ctx, 'chatMessage', 'read');
    const limit = Math.min(Math.max(q.limit ?? 100, 1), 500);
    return this.db.withTenantTx(ctx, async (tx) => {
      await this.rowOf(tx, id);
      const rs = await rows<MsgRow>(tx, sql`select * from chat_message where conversation_id = ${id} and deleted_at is null ${q.before ? sql`and created_at < ${q.before}::timestamptz` : sql``} order by created_at desc, id desc limit ${limit}`);
      return rs.reverse().map(presentMessage);
    });
  }

  /** Every message across all of a contact's conversations: the cross-channel thread. */
  async personThread(ctx: RequestContext, personId: string, limit = 200) {
    await this.perms.assertObject(ctx, 'chatMessage', 'read');
    return this.db.withTenantTx(ctx, async (tx) => {
      const convs = await rows<ConvRow>(tx, sql`select * from conversation where person_id = ${personId} and deleted_at is null order by last_message_at desc nulls last`);
      const msgs = await rows<MsgRow & { channel: string }>(tx, sql`select m.*, c.channel from chat_message m join conversation c on c.id = m.conversation_id
        where c.person_id = ${personId} and m.deleted_at is null and c.deleted_at is null order by m.created_at desc limit ${limit}`);
      return { conversations: convs.map((c) => presentConversation(c)), messages: msgs.reverse().map((m) => ({ ...presentMessage(m), channel: m.channel })) };
    });
  }
}
