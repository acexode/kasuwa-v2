import { autoLinkArticles } from '../knowledge/article-links';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, row, rows, toIso, type Tx } from '../../core/db/db.service';
import { badRequest, conflict, notFound, unprocessable } from '../../core/http/problem';
import { PermissionService } from '../../core/permissions/permission.service';
import { RecordsService } from '../../core/records/records.service';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { ComposerService } from '../messaging/composer.service';
import { MAILER, type Mailer } from '../messaging/mailer/mailer';
import { renderMergeFields } from '../messaging/merge-fields';
import { NotificationService } from '../notifications/notifications.service';
import { ServiceAdminService, MACRO_FIELDS } from './admin.service';
import { QueuesService } from './queues.service';
import { checkStatusChange, stripReplyPrefixes, ticketToken } from './rules';
import { SlaService, type TicketRow } from './sla.service';
import type { TicketPriority } from './standard-objects';

export type TicketInput = {
  subject: string; description?: string; priority?: TicketPriority; ticketType?: string; channel?: string; contactId?: string | null; requesterEmail?: string | null;
  accountId?: string | null; queueId?: string | null; assigneeId?: string | null; programmeId?: string | null; parentTicketId?: string | null;
};

type MsgRow = {
  id: string; ticket_id: string; kind: 'public' | 'internal' | 'system'; direction: 'inbound' | 'outbound' | 'internal'; author_member_id: string | null; author_person_id: string | null;
  author_name: string | null; body_text: string; body_html: string | null; channel: string; delivery: string; delivery_error: string | null; created_at: string;
};
export const messageView = (m: MsgRow) => ({
  id: m.id, ticketId: m.ticket_id, kind: m.kind, direction: m.direction, authorMemberId: m.author_member_id, authorPersonId: m.author_person_id, authorName: m.author_name,
  bodyText: m.body_text, bodyHtml: m.body_html, channel: m.channel, delivery: m.delivery, deliveryError: m.delivery_error, createdAt: toIso(m.created_at),
});

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const nl2br = (s: string): string => esc(s).replace(/\n/g, '<br>');
const personName = (n: unknown): string => {
  const o = (n ?? {}) as { firstName?: string; lastName?: string };
  return [o.firstName, o.lastName].filter(Boolean).join(' ').trim();
};

@Injectable()
export class TicketsService {
  private readonly log = new Logger('TicketsService');

  constructor(
    private readonly db: DbService,
    private readonly records: RecordsService,
    private readonly queues: QueuesService,
    private readonly sla: SlaService,
    private readonly admin: ServiceAdminService,
    private readonly perms: PermissionService,
    @Inject(MAILER) private readonly mailer: Mailer,
    @Optional() private readonly composer?: ComposerService,
    @Optional() private readonly notifications?: NotificationService,
  ) {}

  // ---- creation and intake ------------------------------------------------------------------------------------

  /** Finds the person by email (primary or additional); creates one when missing so every ticket has a contact. */
  async resolveContact(tx: Tx, ctx: RequestContext, email: string, programmeId?: string | null): Promise<string> {
    const e = email.trim().toLowerCase();
    const found = await row<{ id: string }>(tx, sql`select id from person where deleted_at is null and (lower(emails->>'primaryEmail') = ${e}
      or exists (select 1 from jsonb_array_elements_text(coalesce(emails->'additionalEmails', '[]'::jsonb)) x where lower(x) = ${e})) order by created_at limit 1`);
    if (found) return found.id;
    const local = e.split('@')[0] ?? e;
    const created = await this.records.create(tx, ctx, 'person', { name: { firstName: local, lastName: '' }, emails: { primaryEmail: e, additionalEmails: [] }, ...(programmeId ? { programmeId } : {}) });
    return created.id as string;
  }

  /** Creates a ticket (through the records engine, so permissions, hooks, timeline and events apply) and runs intake. */
  async create(ctx: RequestContext, input: TicketInput, firstMessage: { authorPersonId?: string | null; emailMessageId?: string | null } = {}) {
    const id = await this.db.withTenantTx(ctx, async (tx) => {
      let contactId = input.contactId ?? null;
      if (!contactId && input.requesterEmail) contactId = await this.resolveContact(tx, ctx, input.requesterEmail, input.programmeId);
      let accountId = input.accountId ?? null;
      if (!accountId && contactId) accountId = (await row<{ company_id: string | null }>(tx, sql`select company_id from person where id = ${contactId}`))?.company_id ?? null;
      const rec = await this.records.create(tx, ctx, 'ticket', {
        subject: input.subject, description: input.description ?? null, priority: input.priority ?? 'normal', ticketType: input.ticketType ?? 'question', channel: input.channel ?? 'web',
        contactId, accountId, requesterEmail: input.requesterEmail?.trim().toLowerCase() ?? null, queueId: input.queueId ?? null, assigneeId: input.assigneeId ?? null,
        parentTicketId: input.parentTicketId ?? null, ...(input.programmeId ? { programmeId: input.programmeId } : {}),
      });
      if (input.description) {
        await tx.execute(sql`insert into ticket_message (tenant_id, programme_id, ticket_id, kind, direction, author_person_id, author_name, body_text, body_html, channel, email_message_id)
          values (${ctx.tenantId}, ${(rec.programmeId as string | null) ?? null}, ${rec.id as string}, 'public', 'inbound', ${firstMessage.authorPersonId ?? contactId}, ${input.requesterEmail ?? null},
            ${input.description}, ${nl2br(input.description)}, ${input.channel ?? 'web'}, ${firstMessage.emailMessageId ?? null})`);
      }
      return rec.id as string;
    });
    await this.intake(ctx.tenantId, id);
    return this.get(ctx, id);
  }

  /** Routing, assignment and SLA start. Idempotent: the `intake_done` flag is claimed atomically. */
  async intake(tenantId: string, ticketId: string): Promise<void> {
    const sys = systemContext(tenantId);
    const notify = await this.db.withTenantTx(sys, async (tx) => {
      const claimed = await row<{ id: string }>(tx, sql`update ticket set intake_done = true where id = ${ticketId} and not intake_done and deleted_at is null returning id`);
      if (!claimed) return null;
      const rec = await this.records.get(tx, sys, 'ticket', ticketId);
      const patch: Record<string, unknown> = {};
      const queueId = await this.queues.routeQueue(tx, rec);
      if (queueId && queueId !== rec.queueId) patch.queueId = queueId;
      if (!rec.assigneeId && queueId) {
        const who = await this.queues.pickAssignee(tx, queueId);
        if (who) patch.assigneeId = who;
      }
      if (Object.keys(patch).length) await this.records.update(tx, sys, 'ticket', ticketId, patch);
      const after = { ...rec, ...patch };
      const t = (await row<TicketRow>(tx, sql`select * from ticket where id = ${ticketId}`))!;
      await this.sla.start(tx, t, after);
      await this.consumeCase(tx, after);
      return patch.assigneeId ? { memberId: patch.assigneeId as string, number: t.number, subject: t.subject } : null;
    });
    if (notify) {
      await this.notifications?.notify(tenantId, { memberIds: [notify.memberId], type: 'ticket.assigned', title: `Ticket #${notify.number} assigned to you`, body: notify.subject, link: `/objects/ticket/${ticketId}`, data: { ticketId } }).catch(() => undefined);
    }
  }

  /** A "cases" entitlement is spent when a ticket arrives for the account. */
  private async consumeCase(tx: Tx, rec: Record<string, unknown>): Promise<void> {
    if (!rec.accountId) return;
    const today = new Date().toISOString().slice(0, 10);
    await tx.execute(sql`update entitlement set used = used + 1 where id = (select id from entitlement where company_id = ${rec.accountId as string} and kind = 'cases' and is_active
      and (starts_on is null or starts_on <= ${today}::date) and (ends_on is null or ends_on >= ${today}::date) and (total is null or used < total) order by created_at limit 1 for update)`);
  }

  // ---- reads --------------------------------------------------------------------------------------------------

  async get(ctx: RequestContext, id: string) {
    return this.db.withTenantTx(ctx, (tx) => this.records.get(tx, ctx, 'ticket', id));
  }

  /** Throws 404 when the ticket is not visible to the caller (tenant, programme and object permission applied by the records engine). */
  private async visible(tx: Tx, ctx: RequestContext, id: string): Promise<Record<string, unknown>> {
    try { return await this.records.get(tx, ctx, 'ticket', id); } catch (e) {
      if ((e as { getStatus?: () => number }).getStatus?.() === 404) throw notFound('Ticket not found');
      throw e;
    }
  }

  async thread(ctx: RequestContext, id: string, opts: { includeInternal?: boolean } = {}) {
    return this.db.withTenantTx(ctx, async (tx) => {
      await this.visible(tx, ctx, id);
      const list = await rows<MsgRow>(tx, sql`select * from ticket_message where ticket_id = ${id} order by created_at, id`);
      return list.filter((m) => opts.includeInternal !== false || m.kind === 'public').map(messageView);
    });
  }

  // ---- replies ------------------------------------------------------------------------------------------------

  async reply(ctx: RequestContext, id: string, input: { body: string; kind?: 'public' | 'internal'; sendEmail?: boolean; status?: string }) {
    const kind = input.kind ?? 'public';
    const { msg, ticket, contactEmail } = await this.db.withTenantTx(ctx, async (tx) => {
      const rec = await this.visible(tx, ctx, id);
      if (rec.status === 'closed') throw conflict('This ticket is closed. Create a follow-up ticket instead.');
      await this.perms.assertObject(ctx, 'ticket', 'update', tx);
      const t = (await row<TicketRow>(tx, sql`select * from ticket where id = ${id}`))!;
      const name = ctx.userName ?? null;
      const m = (await row<MsgRow>(tx, sql`insert into ticket_message (tenant_id, programme_id, ticket_id, kind, direction, author_member_id, author_name, body_text, body_html, channel)
        values (${ctx.tenantId}, ${t.programme_id}, ${id}, ${kind}, ${kind === 'public' ? 'outbound' : 'internal'}, ${ctx.memberId}, ${name}, ${input.body}, ${nl2br(input.body)}, ${rec.channel as string}) returning *`))!;
      if (kind === 'public') await this.sla.onAgentReply(tx, t);
      // A reply that points at a knowledge article counts as answering with it, the same as the manual Link toggle.
      if (kind === 'public') await autoLinkArticles(tx, { tenantId: ctx.tenantId, ticketId: id, memberId: ctx.memberId ?? null, body: input.body });
      const patch: Record<string, unknown> = {};
      if (input.status && input.status !== rec.status) patch.status = input.status;
      else if (kind === 'public' && rec.status === 'new') patch.status = 'open';
      if (!rec.assigneeId && ctx.memberId) patch.assigneeId = ctx.memberId; // replying claims an unassigned ticket
      if (Object.keys(patch).length) {
        if (patch.status) {
          const why = checkStatusChange(rec.status as string, patch.status as string);
          if (why) throw unprocessable(why, [{ field: 'status', message: why }]);
        }
        await this.records.update(tx, ctx, 'ticket', id, patch);
      }
      let email: string | null = null;
      if (kind === 'public' && input.sendEmail !== false) {
        email = (rec.requesterEmail as string | null) ?? null;
        if (rec.contactId) email = (await row<{ e: string | null }>(tx, sql`select emails->>'primaryEmail' as e from person where id = ${rec.contactId as string}`))?.e ?? email;
      }
      return { msg: m, ticket: { ...rec, number: t.number }, contactEmail: email };
    });
    let out = msg;
    if (contactEmail) out = await this.deliver(ctx, msg, ticket, contactEmail);
    return messageView(out);
  }

  /** Email delivery never fails the reply: the outcome is stored on the message so agents can see and retry. */
  private async deliver(ctx: RequestContext, m: MsgRow, ticket: Record<string, unknown>, to: string): Promise<MsgRow> {
    const subject = `Re: ${stripReplyPrefixes(ticket.subject as string)} ${ticketToken(ticket.number as number)}`;
    let delivery = 'sent', error: string | null = null;
    try {
      const settings = await this.admin.getSettings(ctx);
      if (settings.emailAccountId && this.composer) {
        await this.composer.send(ctx, { accountId: settings.emailAccountId, to: [to], subject, html: m.body_html ?? nl2br(m.body_text), text: m.body_text });
      } else {
        const r = await this.mailer.send({ to, subject, html: m.body_html ?? nl2br(m.body_text), text: m.body_text });
        if (!r.accepted.length) { delivery = 'failed'; error = 'The mailer rejected the message'; }
      }
    } catch (e) {
      delivery = 'failed';
      error = (e as Error).message.slice(0, 500);
      this.log.warn(`ticket reply email failed: ${error}`);
    }
    return this.db.withTenantTx(ctx, async (tx) => (await row<MsgRow>(tx, sql`update ticket_message set delivery = ${delivery}, delivery_error = ${error} where id = ${m.id} returning *`))!);
  }

  /** A customer message arriving by portal, email or channel. Works without a user context (system actor). */
  async customerMessage(tenantId: string, ticketId: string, input: { body: string; personId?: string | null; channel?: string; emailMessageId?: string | null; authorName?: string | null }) {
    const sys = systemContext(tenantId);
    return this.db.withTenantTx(sys, async (tx) => {
      const rec = await this.visible(tx, sys, ticketId);
      if (input.emailMessageId && (await row(tx, sql`select 1 from ticket_message where email_message_id = ${input.emailMessageId}`))) return null; // redelivered event
      const t = (await row<TicketRow>(tx, sql`select * from ticket where id = ${ticketId}`))!;
      const m = (await row<MsgRow>(tx, sql`insert into ticket_message (tenant_id, programme_id, ticket_id, kind, direction, author_person_id, author_name, body_text, body_html, channel, email_message_id)
        values (${tenantId}, ${t.programme_id}, ${ticketId}, 'public', 'inbound', ${input.personId ?? (rec.contactId as string | null)}, ${input.authorName ?? null}, ${input.body}, ${nl2br(input.body)}, ${input.channel ?? 'portal'}, ${input.emailMessageId ?? null}) returning *`))!;
      if (['solved', 'pending', 'on_hold'].includes(rec.status as string)) await this.records.update(tx, sys, 'ticket', ticketId, { status: 'open', solvedAt: null });
      await this.sla.onCustomerMessage(tx, t);
      return messageView(m);
    });
  }

  // ---- merge, split, children ---------------------------------------------------------------------------------

  async merge(ctx: RequestContext, sourceId: string, targetId: string) {
    if (sourceId === targetId) throw badRequest('A ticket cannot be merged into itself');
    return this.db.withTenantTx(ctx, async (tx) => {
      const src = await this.visible(tx, ctx, sourceId);
      const dst = await this.visible(tx, ctx, targetId);
      if (src.mergedIntoId) throw conflict('This ticket was already merged');
      if (dst.mergedIntoId) throw conflict('The target ticket was itself merged into another ticket');
      if (src.status === 'closed' || dst.status === 'closed') throw conflict('Closed tickets cannot be merged');
      const moved = await tx.execute(sql`update ticket_message set ticket_id = ${targetId}, programme_id = ${(dst.programmeId as string | null) ?? null} where ticket_id = ${sourceId} and kind <> 'system'`);
      await tx.execute(sql`update ticket set parent_ticket_id = ${targetId} where parent_ticket_id = ${sourceId} and id <> ${targetId}`);
      await this.sla.cancel(tx, sourceId);
      await this.records.update(tx, ctx, 'ticket', sourceId, { mergedIntoId: targetId, status: 'closed', closedAt: new Date().toISOString(), slaBreached: false });
      const note = (tid: string, p: string | null, text: string) => tx.execute(sql`insert into ticket_message (tenant_id, programme_id, ticket_id, kind, direction, author_member_id, author_name, body_text)
        values (${ctx.tenantId}, ${p}, ${tid}, 'system', 'internal', ${ctx.memberId}, ${ctx.userName ?? null}, ${text})`);
      await note(targetId, (dst.programmeId as string | null) ?? null, `Ticket #${src.number} was merged into this ticket (${moved.rowCount ?? 0} message(s) moved).`);
      await note(sourceId, (src.programmeId as string | null) ?? null, `Merged into ticket #${dst.number}.`);
      return this.records.get(tx, ctx, 'ticket', targetId);
    });
  }

  async split(ctx: RequestContext, ticketId: string, input: { messageIds: string[]; subject?: string }) {
    if (!input.messageIds.length) throw badRequest('Pick at least one message to split off', [{ field: 'messageIds', message: 'Required' }]);
    const newId = await this.db.withTenantTx(ctx, async (tx) => {
      const src = await this.visible(tx, ctx, ticketId);
      const msgs = await rows<MsgRow>(tx, sql`select * from ticket_message where ticket_id = ${ticketId} and kind <> 'system' and id in (select jsonb_array_elements_text(${JSON.stringify(input.messageIds)}::jsonb)::uuid) order by created_at`);
      if (msgs.length !== new Set(input.messageIds).size) throw badRequest('Some messages do not belong to this ticket', [{ field: 'messageIds', message: 'Unknown message' }]);
      const first = msgs[0]!;
      const child = await this.records.create(tx, ctx, 'ticket', {
        subject: input.subject ?? `Split from #${src.number}: ${src.subject as string}`, description: first.body_text, priority: src.priority, ticketType: src.ticketType, channel: src.channel,
        contactId: src.contactId, accountId: src.accountId, requesterEmail: src.requesterEmail, queueId: src.queueId, parentTicketId: ticketId, ...(src.programmeId ? { programmeId: src.programmeId } : {}),
      });
      await tx.execute(sql`update ticket_message set ticket_id = ${child.id as string} where id in (select jsonb_array_elements_text(${JSON.stringify(input.messageIds)}::jsonb)::uuid)`);
      await tx.execute(sql`insert into ticket_message (tenant_id, programme_id, ticket_id, kind, direction, author_member_id, author_name, body_text) values
        (${ctx.tenantId}, ${(src.programmeId as string | null) ?? null}, ${ticketId}, 'system', 'internal', ${ctx.memberId}, ${ctx.userName ?? null}, ${`${msgs.length} message(s) were split into a new ticket.`}),
        (${ctx.tenantId}, ${(src.programmeId as string | null) ?? null}, ${child.id as string}, 'system', 'internal', ${ctx.memberId}, ${ctx.userName ?? null}, ${`Split from ticket #${src.number}.`})`);
      return child.id as string;
    });
    await this.intake(ctx.tenantId, newId);
    return this.get(ctx, newId);
  }

  async createChild(ctx: RequestContext, parentId: string, input: { subject: string; description?: string; priority?: TicketPriority; assigneeId?: string | null }) {
    const parent = await this.db.withTenantTx(ctx, (tx) => this.visible(tx, ctx, parentId));
    return this.create(ctx, {
      ...input, parentTicketId: parentId, contactId: parent.contactId as string | null, accountId: parent.accountId as string | null, channel: parent.channel as string,
      programmeId: (parent.programmeId as string | null) ?? null,
    });
  }

  async children(ctx: RequestContext, id: string) {
    return this.db.withTenantTx(ctx, async (tx) => {
      await this.visible(tx, ctx, id);
      return (await this.records.list(tx, ctx, 'ticket', { filter: { parentTicketId: { eq: id } }, limit: 200 })).data;
    });
  }

  // ---- assignment and macros ----------------------------------------------------------------------------------

  async assign(ctx: RequestContext, id: string, input: { memberId?: string | null; queueId?: string | null; auto?: boolean }) {
    return this.db.withTenantTx(ctx, async (tx) => {
      const rec = await this.visible(tx, ctx, id);
      const patch: Record<string, unknown> = {};
      if (input.queueId !== undefined) patch.queueId = input.queueId;
      if (input.memberId !== undefined) patch.assigneeId = input.memberId;
      if (input.auto) {
        const q = (input.queueId ?? (rec.queueId as string | null)) ?? (await this.queues.routeQueue(tx, rec));
        if (!q) throw unprocessable('No queue to assign from', [{ field: 'queueId', message: 'Set a queue or a default queue first' }]);
        patch.queueId = q;
        patch.assigneeId = await this.queues.pickAssignee(tx, q);
      }
      if (!Object.keys(patch).length) throw badRequest('Nothing to assign');
      return this.records.update(tx, ctx, 'ticket', id, patch);
    });
  }

  async applyMacro(ctx: RequestContext, ticketId: string, macroId: string) {
    const macro = (await this.admin.listMacros(ctx)).find((m) => m.id === macroId);
    if (!macro || !macro.isActive) throw notFound('Macro not found');
    const rec = await this.get(ctx, ticketId);
    const changes: Record<string, unknown> = {};
    for (const k of MACRO_FIELDS) if (macro.changes[k] !== undefined) changes[k] = macro.changes[k];
    const unknown = Object.keys(macro.changes).filter((k) => !(MACRO_FIELDS as readonly string[]).includes(k));
    if (unknown.length) throw unprocessable(`Macro changes unsupported fields: ${unknown.join(', ')}`);
    if (changes.status) {
      const why = checkStatusChange(rec.status as string, changes.status as string);
      if (why) throw unprocessable(why, [{ field: 'status', message: why }]);
    }
    let message: ReturnType<typeof messageView> | null = null;
    if (macro.replyTemplate) {
      const contact = rec.contactId ? await this.db.withTenantTx(ctx, (tx) => row<{ name: unknown }>(tx, sql`select name from person where id = ${rec.contactId as string}`)) : undefined;
      const mergeCtx = { ticket: { number: rec.number, subject: rec.subject, status: changes.status ?? rec.status }, contact: { name: personName(contact?.name), firstName: (contact?.name as { firstName?: string } | undefined)?.firstName ?? '' }, agent: { name: ctx.userName ?? '' } };
      // The reply carries the status change so the whole macro is one atomic ticket update.
      message = await this.reply(ctx, ticketId, { body: renderMergeFields(macro.replyTemplate, mergeCtx), kind: macro.replyKind, status: changes.status as string | undefined });
      delete changes.status;
    }
    const ticket = Object.keys(changes).length ? await this.db.withTenantTx(ctx, (tx) => this.records.update(tx, ctx, 'ticket', ticketId, changes)) : await this.get(ctx, ticketId);
    return { ticket, message };
  }

  async slaFor(ctx: RequestContext, id: string) {
    return this.db.withTenantTx(ctx, async (tx) => {
      await this.visible(tx, ctx, id);
      return this.sla.forTicket(tx, id);
    });
  }
}
