import { Injectable, Logger, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { uuidv7 } from '@kasuwa/shared';
import { DbService, row, rows, toIso } from '../../core/db/db.service';
import { OutboxService } from '../../core/events/outbox.service';
import { badRequest, notFound, unprocessable } from '../../core/http/problem';
import { PermissionService } from '../../core/permissions/permission.service';
import { RecordsService } from '../../core/records/records.service';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { FilesService } from '../files/files.service';
import { patchSchema } from '../channels/patch';
import { ChannelSendService } from '../channels/send.service';
import { normalizePhone } from '../channels/phone';
import type { ChannelSendResult } from '../channels/ports';
import { NotificationService } from '../notifications/notifications.service';
import { RoutingService } from '../routing/routing.service';
import { ConversationsService, presentConversation, presentMessage, type ConvRow, type MsgRow } from './conversations.service';
import { InboxEvents } from './inbox-events';

export const ReplyInput = z.object({
  text: z.string().max(4096).optional(),
  template: z.object({ name: z.string().min(1), language: z.string().optional(), variables: z.array(z.string()).default([]) }).optional(),
  fileIds: z.array(z.string().uuid()).max(10).default([]),
  interactive: z.union([
    z.object({ type: z.literal('buttons'), body: z.string().min(1), buttons: z.array(z.object({ id: z.string().min(1), title: z.string().min(1) })).min(1).max(10) }),
    z.object({ type: z.literal('list'), body: z.string().min(1), buttonLabel: z.string().min(1), rows: z.array(z.object({ id: z.string().min(1), title: z.string().min(1), description: z.string().optional() })).min(1).max(10) }),
  ]).optional(),
});

export const CannedInput = z.object({ name: z.string().min(1).max(120), shortcut: z.string().regex(/^[a-z0-9_-]{1,30}$/i).nullish(), body: z.string().min(1).max(4000), shared: z.boolean().default(true) });

/** `{{contact.firstName}}`, `{{agent.name}}`, ... Unknown variables render empty so a template never leaks braces to a customer. */
export function renderVariables(text: string, scope: Record<string, Record<string, string>>): string {
  return text.replace(/\{\{\s*(\w+)\.(\w+)\s*\}\}/g, (_m, a: string, b: string) => scope[a]?.[b] ?? '');
}

@Injectable()
export class InboxService {
  private readonly log = new Logger(InboxService.name);
  constructor(
    private readonly db: DbService,
    private readonly perms: PermissionService,
    private readonly convs: ConversationsService,
    private readonly send: ChannelSendService,
    private readonly routing: RoutingService,
    private readonly files: FilesService,
    private readonly records: RecordsService,
    private readonly outbox: OutboxService,
    private readonly events: InboxEvents,
    @Optional() private readonly notifications?: NotificationService,
  ) {}

  // ---- replying ------------------------------------------------------------------------------------------------------

  async reply(ctx: RequestContext, conversationId: string, raw: unknown): Promise<ChannelSendResult> {
    const i = ReplyInput.parse(raw);
    await this.perms.assertObject(ctx, 'chatMessage', 'create');
    const conv = await this.db.withTenantTx(ctx, (tx) => this.convs.rowOf(tx, conversationId));
    const media = await Promise.all(i.fileIds.map(async (id) => {
      const f = await this.files.getFile(ctx, id);
      const link = await this.files.downloadUrl(ctx, id);
      return { url: link.url, mimeType: f.mimeType, filename: f.name, caption: i.text, fileId: id };
    }));
    const res = await this.send.send(ctx, { channel: conv.channel, purpose: 'service', conversationId, text: i.text, template: i.template, media: media.length ? media : undefined, interactive: i.interactive, sender: { type: 'AGENT', memberId: ctx.memberId ?? undefined } });
    if (res.status === 'BLOCKED') throw unprocessable(res.detail, [{ field: res.reason, message: res.detail }]);
    // An agent who replies owns the thread (unless it already belongs to a colleague).
    if (res.status === 'SENT' && ctx.memberId && !conv.assignee_id) await this.routing.assign(ctx, conversationId, { memberId: ctx.memberId });
    return res;
  }

  async note(ctx: RequestContext, conversationId: string, raw: unknown) {
    const i = z.object({ text: z.string().min(1).max(4000), mentions: z.array(z.string().uuid()).default([]) }).parse(raw);
    await this.perms.assertObject(ctx, 'chatMessage', 'create');
    const out = await this.db.withTenantTx(ctx, async (tx) => {
      const conv = await this.convs.rowOf(tx, conversationId);
      const valid = i.mentions.length ? (await rows<{ id: string }>(tx, sql`select id from tenant_member where id in (${sql.join(i.mentions.map((m) => sql`${m}::uuid`), sql`, `)})`)).map((r) => r.id) : [];
      const m = await this.convs.insertMessage(tx, ctx, conv, { direction: 'INTERNAL', senderType: 'AGENT', kind: 'NOTE', body: i.text, status: 'RECEIVED', senderMemberId: ctx.memberId, mentions: valid });
      return { conv, m, valid };
    });
    await this.convs.publish(ctx, out.conv, 'message', { messageId: out.m.id, direction: 'INTERNAL' });
    for (const id of out.valid.filter((x) => x !== ctx.memberId)) {
      await this.notifications?.notify(ctx.tenantId, { memberIds: [id], type: 'conversation.mention', title: 'You were mentioned in a conversation', body: i.text.slice(0, 200), link: `/inbox?conversation=${conversationId}` }).catch((e: Error) => this.log.warn(e.message));
    }
    return presentMessage(out.m);
  }

  // ---- state ---------------------------------------------------------------------------------------------------------

  async setStatus(ctx: RequestContext, id: string, raw: unknown) {
    const i = z.object({ status: z.enum(['OPEN', 'SNOOZED', 'DONE']), snoozeUntil: z.string().datetime().optional() }).parse(raw);
    await this.perms.assertObject(ctx, 'conversation', 'update');
    if (i.status === 'SNOOZED' && (!i.snoozeUntil || new Date(i.snoozeUntil) <= new Date())) throw badRequest('Choose a snooze time in the future', [{ field: 'snoozeUntil', message: 'Must be in the future' }]);
    const conv = await this.db.withTenantTx(ctx, async (tx) => {
      const c = await this.convs.rowOf(tx, id);
      await tx.execute(sql`update conversation set status = ${i.status}, snoozed_until = ${i.status === 'SNOOZED' ? i.snoozeUntil! : null}::timestamptz,
          unread_count = case when ${i.status === 'DONE'} then 0 else unread_count end, sla_breached = case when ${i.status === 'DONE'} then false else sla_breached end,
          queued_at = case when ${i.status === 'OPEN' && !c.assignee_id} then coalesce(queued_at, now()) else queued_at end, updated_at = now() where id = ${id}`);
      await this.outbox.emit(tx, ctx, { type: i.status === 'DONE' ? 'conversation.closed' : 'conversation.status_changed', object: 'conversation', recordId: id, payload: { conversationId: id, status: i.status, programmeId: c.programme_id } });
      await tx.execute(sql`update chatbot_session set status = 'DONE', updated_at = now() where conversation_id = ${id} and status = 'ACTIVE' and ${i.status === 'DONE'}`);
      return this.convs.rowOf(tx, id);
    });
    await this.convs.publish(ctx, conv, 'conversation', { change: 'status', status: i.status });
    // A closed conversation frees an agent's capacity unit.
    if (i.status === 'DONE') await this.routing.drain(systemContext(ctx.tenantId)).catch((e: Error) => this.log.warn(e.message));
    return presentConversation(conv);
  }

  async update(ctx: RequestContext, id: string, raw: unknown) {
    const i = z.object({ priority: z.enum(['LOW', 'NORMAL', 'HIGH', 'URGENT']).optional(), subject: z.string().min(1).max(200).optional(), language: z.string().max(10).nullish() }).parse(raw);
    await this.perms.assertObject(ctx, 'conversation', 'update');
    const conv = await this.db.withTenantTx(ctx, async (tx) => {
      const c = await this.convs.rowOf(tx, id);
      await tx.execute(sql`update conversation set priority = ${i.priority ?? c.priority}, subject = ${i.subject ?? c.subject}, language = ${i.language === undefined ? c.language : i.language}, updated_at = now() where id = ${id}`);
      return this.convs.rowOf(tx, id);
    });
    return presentConversation(conv);
  }

  async markRead(ctx: RequestContext, id: string): Promise<void> {
    await this.perms.assertObject(ctx, 'conversation', 'update');
    await this.db.withTenantTx(ctx, async (tx) => {
      await this.convs.rowOf(tx, id);
      await tx.execute(sql`update conversation set unread_count = 0 where id = ${id}`);
    });
  }

  async bulk(ctx: RequestContext, raw: unknown) {
    const i = z.object({
      ids: z.array(z.string().uuid()).min(1).max(100),
      action: z.enum(['assign', 'status', 'priority']),
      memberId: z.string().uuid().nullish(), queueId: z.string().uuid().nullish(),
      status: z.enum(['OPEN', 'DONE']).optional(), snoozeUntil: z.string().datetime().optional(), priority: z.enum(['LOW', 'NORMAL', 'HIGH', 'URGENT']).optional(),
    }).parse(raw);
    const results: { id: string; ok: boolean; error?: string }[] = [];
    for (const id of i.ids) {
      try {
        if (i.action === 'assign') await this.routing.assign(ctx, id, { memberId: i.memberId, queueId: i.queueId });
        else if (i.action === 'status') await this.setStatus(ctx, id, { status: i.status ?? 'DONE' });
        else await this.update(ctx, id, { priority: i.priority });
        results.push({ id, ok: true });
      } catch (e) {
        results.push({ id, ok: false, error: (e as Error).message });
      }
    }
    return { results, succeeded: results.filter((r) => r.ok).length };
  }

  // ---- contact -------------------------------------------------------------------------------------------------------

  async linkContact(ctx: RequestContext, id: string, personId: string) {
    await this.perms.assertObject(ctx, 'conversation', 'update');
    const conv = await this.db.withTenantTx(ctx, async (tx) => {
      const c = await this.convs.rowOf(tx, id);
      const p = await row<{ id: string }>(tx, sql`select id from person where id = ${personId} and deleted_at is null`);
      if (!p) throw notFound('Contact not found');
      await tx.execute(sql`update conversation set person_id = ${personId}, updated_at = now() where id = ${id}`);
      return c;
    });
    return this.convs.get(ctx, conv.id);
  }

  /** Creates a contact from the conversation's address and links it. */
  async createContact(ctx: RequestContext, id: string, raw: unknown) {
    const i = z.object({ firstName: z.string().min(1).max(120), lastName: z.string().max(120).default('') }).parse(raw);
    await this.perms.assertObject(ctx, 'conversation', 'update');
    const conv = await this.db.withTenantTx(ctx, (tx) => this.convs.rowOf(tx, id));
    if (conv.person_id) throw badRequest('This conversation already has a contact');
    const addr = conv.contact_address ?? '';
    const body: Record<string, unknown> = { name: { firstName: i.firstName, lastName: i.lastName } };
    if (addr.includes('@')) body.emails = { primaryEmail: addr, additionalEmails: [] };
    else if (normalizePhone(addr)) body.phones = { primaryPhoneNumber: normalizePhone(addr), additionalPhones: [] };
    const personId = await this.db.withTenantTx(ctx, async (tx) => {
      const p = await this.records.create(tx, ctx, 'person', body);
      await tx.execute(sql`update conversation set person_id = ${String(p.id)}, subject = ${`${i.firstName} ${i.lastName}`.trim()}, updated_at = now() where id = ${id}`);
      return String(p.id);
    });
    return { personId, conversation: await this.convs.get(ctx, id) };
  }

  /** Contact side panel: the person, open deals, other conversations. Kept to fields the record API already exposes. */
  async contactPanel(ctx: RequestContext, id: string) {
    await this.perms.assertObject(ctx, 'conversation', 'read');
    return this.db.withTenantTx(ctx, async (tx) => {
      const c = await this.convs.rowOf(tx, id);
      const person = c.person_id ? await row<{ id: string; first: string | null; last: string | null; email: string | null; phone: string | null; job_title: string | null; city: string | null; company_id: string | null }>(tx, sql`
        select id, name->>'firstName' first, name->>'lastName' last, emails->>'primaryEmail' email, phones->>'primaryPhoneNumber' phone, job_title, city, company_id from person where id = ${c.person_id}`) : undefined;
      const company = person?.company_id ? await row<{ id: string; name: string }>(tx, sql`select id, name from company where id = ${person.company_id}`) : undefined;
      const deals = c.person_id ? await rows<{ id: string; name: string; stage: string; amount: unknown }>(tx, sql`select id, name, stage, amount from opportunity where point_of_contact_id = ${c.person_id} and deleted_at is null and stage not in ('WON','LOST') order by created_at desc limit 5`) : [];
      const others = c.person_id ? await rows<ConvRow>(tx, sql`select * from conversation where person_id = ${c.person_id} and id <> ${c.id} and deleted_at is null order by last_message_at desc nulls last limit 10`) : [];
      return {
        person: person ? { id: person.id, firstName: person.first, lastName: person.last, email: person.email, phone: person.phone, jobTitle: person.job_title, city: person.city, company: company ?? null } : null,
        address: c.contact_address, leadId: c.lead_id, openDeals: deals, otherConversations: others.map((o) => presentConversation(o)),
      };
    });
  }

  // ---- canned responses ------------------------------------------------------------------------------------------------

  async listCanned(ctx: RequestContext) {
    return this.db.withTenantTx(ctx, async (tx) => (await rows<{ id: string; name: string; shortcut: string | null; body: string; owner_member_id: string | null; created_at: string }>(tx, sql`
      select * from canned_response where owner_member_id is null or owner_member_id = ${ctx.memberId} order by name`)).map((r) => ({ id: r.id, name: r.name, shortcut: r.shortcut, body: r.body, shared: r.owner_member_id === null, createdAt: toIso(r.created_at) })));
  }

  async createCanned(ctx: RequestContext, raw: unknown) {
    const i = CannedInput.parse(raw);
    return this.db.withTenantTx(ctx, async (tx) => {
      const r = await row<{ id: string }>(tx, sql`insert into canned_response (id, tenant_id, name, shortcut, body, owner_member_id) values (${uuidv7()}, ${ctx.tenantId}, ${i.name}, ${i.shortcut ?? null}, ${i.body}, ${i.shared ? null : ctx.memberId}) returning id`);
      return { id: r!.id, name: i.name, shortcut: i.shortcut ?? null, body: i.body, shared: i.shared };
    });
  }

  async updateCanned(ctx: RequestContext, id: string, raw: unknown) {
    const i = patchSchema(CannedInput).parse(raw) as Partial<z.infer<typeof CannedInput>>;
    return this.db.withTenantTx(ctx, async (tx) => {
      const cur = await row<{ name: string; shortcut: string | null; body: string; owner_member_id: string | null }>(tx, sql`select * from canned_response where id = ${id} and (owner_member_id is null or owner_member_id = ${ctx.memberId})`);
      if (!cur) throw notFound('Canned response not found');
      const shared = i.shared ?? cur.owner_member_id === null;
      await tx.execute(sql`update canned_response set name = ${i.name ?? cur.name}, shortcut = ${i.shortcut === undefined ? cur.shortcut : i.shortcut}, body = ${i.body ?? cur.body}, owner_member_id = ${shared ? null : ctx.memberId} where id = ${id}`);
      return { id, name: i.name ?? cur.name, shortcut: i.shortcut === undefined ? cur.shortcut : i.shortcut, body: i.body ?? cur.body, shared };
    });
  }

  async deleteCanned(ctx: RequestContext, id: string): Promise<void> {
    await this.db.withTenantTx(ctx, async (tx) => {
      const r = await row(tx, sql`delete from canned_response where id = ${id} and (owner_member_id is null or owner_member_id = ${ctx.memberId}) returning id`);
      if (!r) throw notFound('Canned response not found');
    });
  }

  /** Fills a canned response (or any text) with the conversation's contact and the acting agent. */
  async renderCanned(ctx: RequestContext, conversationId: string, raw: unknown) {
    const i = z.object({ cannedId: z.string().uuid().optional(), text: z.string().optional() }).parse(raw);
    return this.db.withTenantTx(ctx, async (tx) => {
      const c = await this.convs.rowOf(tx, conversationId);
      const body = i.text ?? (await row<{ body: string }>(tx, sql`select body from canned_response where id = ${i.cannedId ?? null} and (owner_member_id is null or owner_member_id = ${ctx.memberId})`))?.body;
      if (body === undefined) throw notFound('Canned response not found');
      const p = c.person_id ? await row<{ first: string | null; last: string | null; city: string | null }>(tx, sql`select name->>'firstName' first, name->>'lastName' last, city from person where id = ${c.person_id}`) : undefined;
      const me = ctx.memberId ? await row<{ name: string | null }>(tx, sql`select u.name from tenant_member m join "user" u on u.id = m.user_id where m.id = ${ctx.memberId}`) : undefined;
      const text = renderVariables(body, {
        contact: { firstName: p?.first ?? '', lastName: p?.last ?? '', name: [p?.first, p?.last].filter(Boolean).join(' ') || c.subject, city: p?.city ?? '' },
        agent: { name: me?.name ?? '', firstName: (me?.name ?? '').split(' ')[0] ?? '' },
        conversation: { channel: c.channel, subject: c.subject },
      });
      return { text };
    });
  }

  // ---- collision detection -------------------------------------------------------------------------------------------

  async presence(ctx: RequestContext, id: string, state: 'viewing' | 'typing' | 'left') {
    await this.perms.assertObject(ctx, 'conversation', 'read');
    const conv = await this.db.withTenantTx(ctx, (tx) => this.convs.rowOf(tx, id));
    const name = await this.db.withTenantTx(ctx, async (tx) => (ctx.memberId ? (await row<{ name: string | null }>(tx, sql`select u.name from tenant_member m join "user" u on u.id = m.user_id where m.id = ${ctx.memberId}`))?.name : null));
    const viewers = await this.events.setPresence(ctx.tenantId, id, { memberId: ctx.memberId ?? ctx.userId, name: name ?? 'Someone', state }, conv.programme_id);
    return { viewers: viewers.filter((v) => v.memberId !== (ctx.memberId ?? ctx.userId)) };
  }
}

export type { MsgRow };
