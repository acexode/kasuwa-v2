import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, rows } from '../../core/db/db.service';
import type { RequestContext } from '../../core/request-context/request-context';

export type Visibility = 'metadata' | 'subject' | 'share_everything';

export type ParticipantView = { role: string; email: string; displayName: string | null; personId: string | null; memberId: string | null };

export type MessageView = {
  id: string;
  threadId: string;
  sentAt: string;
  from: string | null;
  participants: ParticipantView[];
  direction: 'incoming' | 'outgoing';
  isRead: boolean;
  hasAttachments: boolean;
  visibility: Visibility;
  /** Present only at `subject` or higher. */
  subject?: string | null;
  /** Present only at `share_everything`. */
  bodyText?: string | null;
  bodyHtml?: string | null;
  attachments?: unknown[];
};

type MessageRowRaw = {
  id: string; thread_id: string; sent_at: Date | string; from_email: string | null; subject: string | null; body_text: string | null; body_html: string | null;
  has_attachments: boolean; attachments: unknown[]; level: number; direction: 'incoming' | 'outgoing'; is_read: boolean;
};

const LEVELS: Visibility[] = ['metadata', 'subject', 'share_everything'];

/** Reads enforce the channel visibility level: the caller sees the most permissive level of any channel that holds the message. */
export function shapeMessage(r: MessageRowRaw, participants: ParticipantView[]): MessageView {
  const visibility = LEVELS[r.level]!;
  const v: MessageView = {
    id: r.id, threadId: r.thread_id, sentAt: new Date(r.sent_at).toISOString(), from: r.from_email, participants,
    direction: r.direction, isRead: r.is_read, hasAttachments: r.has_attachments, visibility,
  };
  if (r.level >= 1) v.subject = r.subject;
  if (r.level >= 2) {
    v.bodyText = r.body_text;
    v.bodyHtml = r.body_html;
    v.attachments = r.attachments;
  }
  return v;
}

const VISIBLE = (ctx: RequestContext) => sql`
  select m.id, m.thread_id, m.sent_at, m.from_email, m.subject, m.body_text, m.body_html, m.has_attachments, m.attachments,
    max(case when ca.owner_member_id = ${ctx.memberId} then 2 when c.visibility = 'share_everything' then 2 when c.visibility = 'subject' then 1 else 0 end) as level,
    (array_agg(a.direction order by a.id))[1] as direction, bool_and(a.is_read) as is_read
  from message m
  join message_channel_association a on a.message_id = m.id
  join message_channel c on c.id = a.channel_id
  join connected_account ca on ca.id = c.connected_account_id
  where m.tenant_id = ${ctx.tenantId} and m.deleted_at is null`;

@Injectable()
export class MessagesService {
  constructor(private readonly db: DbService) {}

  private async attachParticipants(tx: Parameters<Parameters<DbService['withTenantTx']>[1]>[0], ids: string[]): Promise<Map<string, ParticipantView[]>> {
    const out = new Map<string, ParticipantView[]>();
    if (!ids.length) return out;
    const ps = await rows<{ message_id: string; role: string; email: string; display_name: string | null; person_id: string | null; member_id: string | null }>(
      tx,
      sql`select message_id, role, email, display_name, person_id, member_id from message_participant where message_id in (select jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb)::uuid) order by role, email`,
    );
    for (const p of ps) out.set(p.message_id, [...(out.get(p.message_id) ?? []), { role: p.role, email: p.email, displayName: p.display_name, personId: p.person_id, memberId: p.member_id }]);
    return out;
  }

  /** Emails linked to a record (person, company, ...), newest first. */
  async forRecord(ctx: RequestContext, object: string, recordId: string, limit = 50): Promise<MessageView[]> {
    return this.db.withTenantTx(ctx, async (tx) => {
      const raw = await rows<MessageRowRaw>(
        tx,
        sql`${VISIBLE(ctx)} and m.id in (select message_id from message_record_link where tenant_id = ${ctx.tenantId} and object = ${object} and record_id = ${recordId})
            group by m.id order by m.sent_at desc limit ${limit}`,
      );
      const ps = await this.attachParticipants(tx, raw.map((r) => r.id));
      return raw.map((r) => shapeMessage(r, ps.get(r.id) ?? []));
    });
  }

  async thread(ctx: RequestContext, threadId: string): Promise<MessageView[]> {
    return this.db.withTenantTx(ctx, async (tx) => {
      const raw = await rows<MessageRowRaw>(tx, sql`${VISIBLE(ctx)} and m.thread_id = ${threadId} group by m.id order by m.sent_at asc`);
      const ps = await this.attachParticipants(tx, raw.map((r) => r.id));
      return raw.map((r) => shapeMessage(r, ps.get(r.id) ?? []));
    });
  }

  /** Shared inbox list: threads in one channel with the latest message per thread. */
  async channelInbox(ctx: RequestContext, channelId: string, limit = 50): Promise<MessageView[]> {
    return this.db.withTenantTx(ctx, async (tx) => {
      const raw = await rows<MessageRowRaw>(
        tx,
        sql`${VISIBLE(ctx)} and a.channel_id = ${channelId} and a.is_archived = false group by m.id order by m.sent_at desc limit ${limit}`,
      );
      const ps = await this.attachParticipants(tx, raw.map((r) => r.id));
      return raw.map((r) => shapeMessage(r, ps.get(r.id) ?? []));
    });
  }

  /** Marks read/archived locally and queues write-back to the provider (only for channels the member owns or tenant channels). */
  async setState(ctx: RequestContext, messageId: string, state: { isRead?: boolean; isArchived?: boolean }): Promise<number> {
    return this.db.withTenantTx(ctx, async (tx) => {
      const r = await tx.execute(
        sql`update message_channel_association a set is_read = coalesce(${state.isRead ?? null}::boolean, a.is_read), is_archived = coalesce(${state.isArchived ?? null}::boolean, a.is_archived), writeback_pending = true
            from message_channel c join connected_account ca on ca.id = c.connected_account_id
            where a.message_id = ${messageId} and a.tenant_id = ${ctx.tenantId} and c.id = a.channel_id and (ca.owner_member_id = ${ctx.memberId} or ca.owner_member_id is null)`,
      );
      return r.rowCount ?? 0;
    });
  }
}
