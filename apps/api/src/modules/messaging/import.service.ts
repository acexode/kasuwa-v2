import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { row, rows, type Tx } from '../../core/db/db.service';
import type { Actor } from '../../core/request-context/request-context';
import { normalizeEmail } from '../mail-common/addresses';
import { emitMailEvent } from '../mail-common/events';
import { inList, json } from '../mail-common/sql';
import { shouldSkipMessage, type BlockEntry, type SkipReason } from './import-filters';
import type { ParsedMessage } from './parse';
import { ParticipantService, type AutoCreatePolicy } from './participants.service';

export type ChannelRow = {
  id: string;
  tenant_id: string;
  connected_account_id: string;
  handle: string;
  type: 'email' | 'shared_inbox';
  visibility: string;
  contact_auto_creation: AutoCreatePolicy;
  exclude_non_professional: boolean;
  exclude_groups: boolean;
  exclude_bulk: boolean;
  owner_member_id: string | null;
  aliases: string[];
};

export type ImportOutcome = { status: 'imported' | 'duplicate' | 'skipped'; messageId?: string; reason?: SkipReason };

@Injectable()
export class ImportService {
  constructor(private readonly participants: ParticipantService) {}

  async blocklistFor(tx: Tx, tenantId: string, memberId: string | null): Promise<BlockEntry[]> {
    return rows<BlockEntry>(
      tx,
      sql`select kind, value from blocklist_entry where tenant_id = ${tenantId} and (member_id is null or member_id = ${memberId})`,
    );
  }

  /** Persists one provider message for a channel: filters, dedupes, threads, matches participants, links records. */
  async importMessage(tx: Tx, actor: Actor, ch: ChannelRow, msg: ParsedMessage, blocklist: BlockEntry[], folderId: string | null = null, force = false): Promise<ImportOutcome> {
    const owners = [ch.handle, ...ch.aliases].map(normalizeEmail);
    const skip = shouldSkipMessage(
      msg,
      owners,
      { excludeBulk: ch.exclude_bulk, excludeGroups: ch.exclude_groups, excludeNonProfessional: ch.exclude_non_professional },
      blocklist,
      msg.labels,
    );
    // Shared inboxes take everything except spam: they are team addresses, not personal mail.
    if (!force && skip && !(ch.type === 'shared_inbox' && skip !== 'spam')) return { status: 'skipped', reason: skip };

    const direction = owners.includes(normalizeEmail(msg.from.email)) ? 'outgoing' : 'incoming';
    const seen = await row<{ message_id: string }>(
      tx,
      sql`select message_id from message_channel_association where channel_id = ${ch.id} and provider_message_id = ${msg.providerMessageId}`,
    );
    if (seen) {
      await tx.execute(sql`update message_channel_association set is_read = ${msg.isRead ?? false} where channel_id = ${ch.id} and provider_message_id = ${msg.providerMessageId} and writeback_pending = false`);
      return { status: 'duplicate', messageId: seen.message_id };
    }

    // The same RFC822 message can arrive through several channels (or as our own sent copy): reuse the row.
    const existing = msg.headerMessageId
      ? await row<{ id: string }>(tx, sql`select id from message where tenant_id = ${ch.tenant_id} and header_message_id = ${msg.headerMessageId} limit 1`)
      : undefined;
    let messageId = existing?.id;
    let created = false;

    if (!messageId) {
      const threadId = await this.resolveThread(tx, ch, msg);
      const attachments = msg.attachments.map((a) => ({ filename: a.filename, contentType: a.contentType, size: a.size, contentId: a.contentId ?? null }));
      const inserted = await row<{ id: string }>(
        tx,
        sql`insert into message (tenant_id, thread_id, header_message_id, in_reply_to, refs, subject, body_text, body_html, snippet, from_email, sent_at, has_attachments, attachments)
            values (${ch.tenant_id}, ${threadId}, ${msg.headerMessageId}, ${msg.inReplyTo}, ${sql`array(select jsonb_array_elements_text(${JSON.stringify(msg.references)}::jsonb))`},
                    ${msg.subject}, ${msg.text}, ${msg.html}, ${msg.text.replace(/\s+/g, ' ').slice(0, 200)}, ${normalizeEmail(msg.from.email)}, ${msg.sentAt.toISOString()},
                    ${attachments.length > 0}, ${json(attachments)})
            returning id`,
      );
      messageId = inserted!.id;
      created = true;
      await tx.execute(sql`update message_thread set updated_at = ${msg.sentAt.toISOString()} where id = (select thread_id from message where id = ${messageId}) and updated_at < ${msg.sentAt.toISOString()}`);
    }

    await tx.execute(
      sql`insert into message_channel_association (tenant_id, channel_id, message_id, folder_id, provider_message_id, provider_thread_id, direction, is_read)
          values (${ch.tenant_id}, ${ch.id}, ${messageId}, ${folderId}, ${msg.providerMessageId}, ${msg.providerThreadId}, ${direction}, ${msg.isRead ?? direction === 'outgoing'})
          on conflict (channel_id, provider_message_id) do nothing`,
    );
    if (!created) return { status: 'imported', messageId };

    const people = await this.linkParticipants(tx, actor, ch, msg, messageId, direction, owners);
    await emitMailEvent(tx, ch.tenant_id, actor, direction === 'incoming' ? 'email.received' : 'email.sent', 'message', messageId, {
      channelId: ch.id,
      subject: msg.subject,
      from: msg.from.email,
      to: msg.to.map((a) => a.email),
      personIds: people,
    });
    return { status: 'imported', messageId };
  }

  /** Threading: In-Reply-To / References first, then the provider's own thread id within the channel. */
  private async resolveThread(tx: Tx, ch: ChannelRow, msg: ParsedMessage): Promise<string> {
    const refs = [msg.inReplyTo, ...msg.references].filter((r): r is string => !!r);
    if (refs.length) {
      const hit = await row<{ thread_id: string }>(tx, sql`select thread_id from message where tenant_id = ${ch.tenant_id} and header_message_id in ${inList(refs)} limit 1`);
      if (hit) return hit.thread_id;
    }
    if (msg.providerThreadId) {
      const hit = await row<{ thread_id: string }>(
        tx,
        sql`select m.thread_id from message_channel_association a join message m on m.id = a.message_id
            where a.channel_id = ${ch.id} and a.provider_thread_id = ${msg.providerThreadId} limit 1`,
      );
      if (hit) return hit.thread_id;
    }
    const t = await row<{ id: string }>(tx, sql`insert into message_thread (tenant_id, subject) values (${ch.tenant_id}, ${msg.subject}) returning id`);
    return t!.id;
  }

  private async linkParticipants(tx: Tx, actor: Actor, ch: ChannelRow, msg: ParsedMessage, messageId: string, direction: 'incoming' | 'outgoing', owners: string[]): Promise<string[]> {
    type Role = 'from' | 'to' | 'cc' | 'bcc';
    const all: { role: Role; a: ParsedMessage['from'] }[] = [
      // filtered below
      { role: 'from' as Role, a: msg.from },
      ...msg.to.map((a) => ({ role: 'to' as const, a })),
      ...msg.cc.map((a) => ({ role: 'cc' as const, a })),
      ...msg.bcc.map((a) => ({ role: 'bcc' as const, a })),
    ].filter((p) => p.a.email);
    const matched = await this.participants.match(tx, ch.tenant_id, all.map((p) => p.a.email));
    const candidates = all.filter((p) => !owners.includes(normalizeEmail(p.a.email))).map((p) => p.a);
    const createdIds = await this.participants.autoCreate(tx, ch.tenant_id, ch.contact_auto_creation, direction, candidates, matched);

    for (const p of all) {
      const m = matched.get(normalizeEmail(p.a.email))!;
      await tx.execute(
        sql`insert into message_participant (tenant_id, message_id, role, email, display_name, person_id, member_id)
            values (${ch.tenant_id}, ${messageId}, ${p.role}, ${m.email}, ${p.a.name}, ${m.personId}, ${m.memberId})`,
      );
    }
    const personIds = [...new Set([...matched.values()].map((m) => m.personId).filter((x): x is string => !!x))];
    const companyIds = [...new Set([...matched.values()].map((m) => m.companyId).filter((x): x is string => !!x))];
    const links = [...personIds.map((id) => ['person', id] as const), ...companyIds.map((id) => ['company', id] as const)];
    for (const [object, recordId] of links) {
      await tx.execute(sql`insert into message_record_link (tenant_id, message_id, object, record_id) values (${ch.tenant_id}, ${messageId}, ${object}, ${recordId}) on conflict do nothing`);
      // Timeline: "email linked".
      await tx.execute(
        sql`insert into timeline_activity (tenant_id, name, properties, happened_at, target_object, target_id, linked_object, linked_id, linked_cached_name)
            values (${ch.tenant_id}, 'message.linked', ${json({ subject: msg.subject, direction })}, ${msg.sentAt.toISOString()}, ${object}, ${recordId}, 'message', ${messageId}, ${msg.subject})`,
      );
    }
    for (const id of createdIds) {
      await emitMailEvent(tx, ch.tenant_id, actor, 'record.created', 'person', id, { record: { id, source: 'email_sync' }, programmeId: null });
    }
    return personIds;
  }
}
