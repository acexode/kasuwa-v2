import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, rows, Tx } from '../../core/db/db.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { NotificationService } from '../notifications/notifications.service';
import { extractMentions } from './rich-text';

export type MentionSource = { type: 'note' | 'task' | 'comment'; id: string; title: string; link: string };

/** Directory entry. Job title and pronunciation come from the member's own profile card. */
export type MemberLite = { id: string; name: string; email: string; jobTitle: string | null; pronunciation: string | null };

@Injectable()
export class MentionsService {
  constructor(private readonly notifications: NotificationService, private readonly dbs: DbService) {}

  /**
   * Syncs `mention` rows with the document and returns the members mentioned for the first time.
   * Run inside the save transaction; call `notifyNew` after it commits so a rollback never notifies.
   */
  async sync(tx: Tx, ctx: RequestContext, source: MentionSource, doc: unknown): Promise<string[]> {
    const wanted = extractMentions(doc);
    // Only real, active members of this tenant can be mentioned (RLS scopes the lookup).
    const valid = wanted.length
      ? (await rows<{ id: string }>(tx, sql`select id from tenant_member where status = 'active' and id = any(${sql.raw(`'{${wanted.filter((w) => /^[0-9a-f-]{36}$/i.test(w)).join(',')}}'::uuid[]`)})`)).map((r) => r.id)
      : [];
    const existing = (await rows<{ member_id: string }>(tx, sql`select member_id from mention where source_type = ${source.type} and source_id = ${source.id}`)).map((r) => r.member_id);
    const added = valid.filter((v) => !existing.includes(v));
    for (const m of added) {
      await tx.execute(sql`insert into mention (tenant_id, source_type, source_id, member_id) values (${ctx.tenantId}, ${source.type}, ${source.id}, ${m}) on conflict do nothing`);
    }
    const removed = existing.filter((e) => !valid.includes(e));
    for (const m of removed) {
      await tx.execute(sql`delete from mention where source_type = ${source.type} and source_id = ${source.id} and member_id = ${m}`);
    }
    return added;
  }

  /** Active members of the tenant, for @mention and assignee pickers. */
  /** Mentionable / assignable members. `ids` is an exact lookup (any status) used to resolve member references to names in bulk. */
  async listMembers(ctx: RequestContext, q = '', limit = 20, ids?: string[]): Promise<MemberLite[]> {
    if (ids) {
      const uuids = ids.filter((i) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(i)).slice(0, 200);
      if (!uuids.length) return [];
      return this.dbs.withTenantTx(ctx, (tx) => rows<MemberLite>(tx, sql`
        select m.id, u.name, u.email, u.preferences #>> '{profile,jobTitle}' as "jobTitle", u.preferences #>> '{profile,pronunciation}' as pronunciation from tenant_member m join "user" u on u.id = m.user_id
        where m.id in (${sql.join(uuids.map((i) => sql`${i}::uuid`), sql`, `)}) order by u.name`));
    }
    const like = `%${q.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
    return this.dbs.withTenantTx(ctx, (tx) => rows<MemberLite>(tx, sql`
      select m.id, u.name, u.email, u.preferences #>> '{profile,jobTitle}' as "jobTitle", u.preferences #>> '{profile,pronunciation}' as pronunciation from tenant_member m join "user" u on u.id = m.user_id
      where m.status = 'active' and (u.name ilike ${like} or u.email ilike ${like}) order by u.name limit ${Math.min(limit, 100)}`));
  }

  async notifyNew(ctx: RequestContext, source: MentionSource, memberIds: string[]): Promise<void> {
    if (!memberIds.length) return;
    await this.notifications.notify(ctx.tenantId, {
      memberIds,
      skipMemberId: ctx.memberId,
      type: 'mention',
      title: `You were mentioned in ${source.type === 'comment' ? 'a comment' : `a ${source.type}`}`,
      body: source.title,
      link: source.link,
      data: { sourceType: source.type, sourceId: source.id },
    });
  }
}
