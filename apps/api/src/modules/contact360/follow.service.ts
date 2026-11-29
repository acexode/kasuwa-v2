import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, row, rows } from '../../core/db/db.service';
import { badRequest } from '../../core/http/problem';
import { RecordsService } from '../../core/records/records.service';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { NotificationService } from '../notifications/notifications.service';

export type FollowStatus = { following: boolean; followers: number };

/** Event types that count as "activity" on a followed record. Plain reads and our own notifications never do. */
export const FOLLOW_EVENT_TYPES = ['record.updated', 'record.deleted', 'record.restored', 'message.received', 'call.ended', 'call.missed', 'payment.received'];

/** Call and payment events point at the record they belong to through these payload keys. */
const LINK_KEYS: Record<string, string> = { personId: 'person', companyId: 'company', opportunityId: 'opportunity', leadId: 'lead', ticketId: 'ticket' };

const isUuid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

/** Pure: the records an event is "about", so followers of a person hear about the person's calls too. */
export function eventTargets(event: { object: string | null; recordId: string | null; payload: Record<string, unknown> }): { object: string; id: string }[] {
  const out = new Map<string, { object: string; id: string }>();
  if (event.object && isUuid(event.recordId)) out.set(`${event.object}:${event.recordId}`, { object: event.object, id: event.recordId });
  for (const [key, object] of Object.entries(LINK_KEYS)) {
    const id = event.payload[key];
    if (isUuid(id)) out.set(`${object}:${id}`, { object, id });
  }
  return [...out.values()];
}

/** Pure: one line saying what happened, without field values (they may be sensitive). */
export function activityLine(type: string, payload: Record<string, unknown>): string {
  switch (type) {
    case 'record.updated': {
      const changed = Array.isArray(payload.changedFields) ? (payload.changedFields as string[]).filter((f) => !['updatedAt', 'updatedBy', 'position'].includes(f)) : [];
      return changed.length ? `Changed: ${changed.slice(0, 4).join(', ')}${changed.length > 4 ? ` +${changed.length - 4}` : ''}` : 'Was updated';
    }
    case 'record.deleted': return 'Was deleted';
    case 'record.restored': return 'Was restored';
    case 'message.received': return 'New message received';
    case 'call.ended': return 'A call ended';
    case 'call.missed': return 'Missed call';
    case 'payment.received': return 'Payment received';
    default: return 'New activity';
  }
}

export type FollowEventInput = { id: string; tenantId: string; type: string; object: string | null; recordId: string | null; payload: Record<string, unknown>; actor: { type: string; id: string } };

@Injectable()
export class FollowService {
  constructor(private readonly dbs: DbService, private readonly records: RecordsService, private readonly notifications: NotificationService) {}

  private member(ctx: RequestContext): string {
    if (!ctx.memberId) throw badRequest('Only workspace members can follow records');
    return ctx.memberId;
  }

  async status(ctx: RequestContext, object: string, id: string): Promise<FollowStatus> {
    return this.dbs.withTenantTx(ctx, async (tx) => {
      await this.records.get(tx, ctx, object, id, { withDeleted: true });
      const r = await row<{ followers: string; mine: boolean }>(tx, sql`
        select count(*)::text as followers, coalesce(bool_or(member_id = ${ctx.memberId ?? null}), false) as mine
        from record_follow where object = ${object} and record_id = ${id}`);
      return { following: r?.mine === true, followers: Number(r?.followers ?? 0) };
    });
  }

  async follow(ctx: RequestContext, object: string, id: string): Promise<FollowStatus> {
    const member = this.member(ctx);
    await this.dbs.withTenantTx(ctx, async (tx) => {
      await this.records.get(tx, ctx, object, id, { withDeleted: true });
      await tx.execute(sql`insert into record_follow (tenant_id, member_id, object, record_id) values (${ctx.tenantId}, ${member}, ${object}, ${id})
        on conflict (tenant_id, member_id, object, record_id) do nothing`);
    });
    return this.status(ctx, object, id);
  }

  async unfollow(ctx: RequestContext, object: string, id: string): Promise<FollowStatus> {
    const member = this.member(ctx);
    await this.dbs.withTenantTx(ctx, (tx) => tx.execute(sql`delete from record_follow where member_id = ${member} and object = ${object} and record_id = ${id}`));
    return this.status(ctx, object, id);
  }

  /** Tells every follower of the event's records, once each, except the person who caused it. */
  async notifyFollowers(event: FollowEventInput): Promise<number> {
    const targets = eventTargets(event);
    if (!targets.length) return 0;
    const ctx = systemContext(event.tenantId);
    const found = await this.dbs.withTenantTx(ctx, async (tx) => {
      const out: { member_id: string; object: string; record_id: string }[] = [];
      for (const t of targets) out.push(...(await rows<{ member_id: string; object: string; record_id: string }>(tx, sql`select member_id, object, record_id from record_follow where object = ${t.object} and record_id = ${t.id}`)));
      if (!out.length) return { out, actorMember: null, slug: '' };
      const actorMember = event.actor.type === 'user' ? (await row<{ id: string }>(tx, sql`select id from tenant_member where user_id = ${event.actor.id}`))?.id ?? null : null;
      const slug = (await row<{ slug: string }>(tx, sql`select slug from tenant where id = ${event.tenantId}`))?.slug ?? '';
      return { out, actorMember, slug };
    });
    if (!found.out.length) return 0;
    // One notification per member, about the first record they follow that the event touches.
    const first = new Map<string, { object: string; record_id: string }>();
    for (const f of found.out) if (!first.has(f.member_id)) first.set(f.member_id, f);
    let sent = 0;
    for (const [memberId, f] of first) {
      if (memberId === found.actorMember) continue;
      const made = await this.notifications.notify(event.tenantId, {
        memberIds: [memberId], type: 'follow.activity', title: `Activity on a ${f.object} you follow`, body: activityLine(event.type, event.payload),
        link: `/${found.slug}/objects/${f.object}/${f.record_id}`, data: { object: f.object, recordId: f.record_id, eventId: event.id, eventType: event.type },
      });
      sent += made.length;
    }
    return sent;
  }
}
