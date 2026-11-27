import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DbService, row, rows, toIso, type Tx } from '../../core/db/db.service';
import { OutboxService } from '../../core/events/outbox.service';
import { conflict, forbidden, notFound, parse, ProblemException, unprocessable } from '../../core/http/problem';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { pgArray } from "../portal/pg";
import { NotificationService } from '../notifications/notifications.service';
import type { PortalPrincipal } from '../portal/portal-auth';
import { portalSystemContext } from '../portal/portal-auth';
import { LogPortalMail, PORTAL_MAIL_PORT, SERVICE_PORTAL_PORT, type PortalMailPort, type ServicePortalPort } from '../portal/ports';

const POSTS_PER_HOUR = 20;

const topicSchema = z.object({ categoryId: z.string().uuid(), title: z.string().trim().min(5).max(200), body: z.string().trim().min(5).max(20000) });
const replySchema = z.object({ body: z.string().trim().min(2).max(20000) });
const flagSchema = z.object({ reason: z.string().trim().max(500).optional() });

type Actor = { key: string; portalUserId: string | null; memberId: string | null; name: string };
const portalActor = (p: PortalPrincipal): Actor => ({ key: `p:${p.portalUserId}`, portalUserId: p.portalUserId, memberId: null, name: p.name || p.email.split('@')[0]! });
const memberActor = (ctx: RequestContext): Actor => ({ key: `m:${ctx.memberId}`, portalUserId: null, memberId: ctx.memberId, name: ctx.userName || 'Staff' });

type CatRow = { id: string; name: string; slug: string | null; description: string | null; visibility: string; requires_moderation: boolean; portal_id: string | null; topic_count?: number };
type TopicRow = {
  id: string; title: string; body: string | null; category_id: string; status: string; author_name: string | null; author_portal_user_id: string | null; is_pinned: boolean; best_reply_id: string | null;
  reply_count: number; upvotes: number; flag_count: number; ticket_id: string | null; last_activity_at: string; created_at: string;
};
type ReplyRow = { id: string; topic_id: string; body: string; status: string; author_name: string | null; author_portal_user_id: string | null; upvotes: number; flag_count: number; is_best: boolean; created_at: string };

const presentCategory = (c: CatRow) => ({ id: c.id, name: c.name, slug: c.slug, description: c.description, visibility: c.visibility, requiresModeration: c.requires_moderation, topicCount: c.topic_count ?? 0 });
const presentTopic = (t: TopicRow, viewer?: string) => ({
  id: t.id, title: t.title, body: t.body, categoryId: t.category_id, status: t.status, author: t.author_name, isMine: !!viewer && t.author_portal_user_id === viewer, isPinned: t.is_pinned,
  bestReplyId: t.best_reply_id, replyCount: t.reply_count, upvotes: t.upvotes, escalated: !!t.ticket_id, lastActivityAt: toIso(t.last_activity_at), createdAt: toIso(t.created_at),
});
const presentReply = (r: ReplyRow, viewer?: string) => ({ id: r.id, topicId: r.topic_id, body: r.body, status: r.status, author: r.author_name, isMine: !!viewer && r.author_portal_user_id === viewer, upvotes: r.upvotes, isBest: r.is_best, createdAt: toIso(r.created_at) });

/** Forums for portal users and staff: categories, topics, replies, votes, best answer, moderation and ticket escalation. */
@Injectable()
export class CommunityService {
  private readonly log = new Logger(CommunityService.name);

  constructor(
    private readonly dbs: DbService,
    private readonly outbox: OutboxService,
    @Optional() private readonly notifications?: NotificationService,
    @Optional() @Inject(PORTAL_MAIL_PORT) private readonly mail: PortalMailPort = new LogPortalMail(),
    @Optional() @Inject(SERVICE_PORTAL_PORT) private readonly tickets?: ServicePortalPort,
  ) {}

  private sys(tenantId: string, portalUserId?: string): RequestContext {
    return portalUserId ? portalSystemContext(tenantId, portalUserId) : systemContext(tenantId);
  }

  /* ---------- reading (portal and public) ---------- */

  /** `publicOnly` is the anonymous view: only categories marked public, belonging to this portal or to every portal. */
  async categories(tenantId: string, portalId: string, publicOnly: boolean) {
    const r = await this.dbs.withTenantTx(this.sys(tenantId), (tx) => rows<CatRow>(tx, sql`
      select c.*, (select count(*)::int from community_topic t where t.category_id = c.id and t.status in ('OPEN', 'CLOSED') and t.deleted_at is null) as topic_count
      from community_category c where c.deleted_at is null and (c.portal_id is null or c.portal_id = ${portalId}) ${publicOnly ? sql`and c.visibility = 'public'` : sql``} order by c.position, c.name`));
    return r.map(presentCategory);
  }

  private async visibleCategory(tx: Tx, categoryId: string, portalId: string, publicOnly: boolean): Promise<CatRow> {
    const c = await row<CatRow>(tx, sql`select * from community_category where id = ${categoryId} and deleted_at is null and (portal_id is null or portal_id = ${portalId}) ${publicOnly ? sql`and visibility = 'public'` : sql``}`);
    if (!c) throw notFound('Category not found');
    return c;
  }

  async topics(tenantId: string, portalId: string, publicOnly: boolean, opts: { categoryId?: string; limit?: number; offset?: number; q?: string }, viewer?: string) {
    const limit = Math.min(Math.max(opts.limit ?? 25, 1), 100);
    const r = await this.dbs.withTenantTx(this.sys(tenantId), async (tx) => {
      if (opts.categoryId) await this.visibleCategory(tx, opts.categoryId, portalId, publicOnly);
      const q = opts.q ? `%${opts.q.replace(/[%_\\]/g, '')}%` : null;
      return rows<TopicRow>(tx, sql`
        select t.* from community_topic t join community_category c on c.id = t.category_id
        where t.deleted_at is null and c.deleted_at is null and (c.portal_id is null or c.portal_id = ${portalId}) ${publicOnly ? sql`and c.visibility = 'public'` : sql``}
          and (t.status in ('OPEN', 'CLOSED') ${viewer ? sql`or (t.status = 'PENDING' and t.author_portal_user_id = ${viewer})` : sql``})
          ${opts.categoryId ? sql`and t.category_id = ${opts.categoryId}` : sql``} ${q ? sql`and (t.title ilike ${q} or t.body ilike ${q})` : sql``}
        order by t.is_pinned desc, t.last_activity_at desc limit ${limit} offset ${Math.max(opts.offset ?? 0, 0)}`);
    });
    return r.map((t) => presentTopic({ ...t, body: t.body ? t.body.slice(0, 280) : null }, viewer));
  }

  async topic(tenantId: string, portalId: string, publicOnly: boolean, id: string, viewer?: string) {
    return this.dbs.withTenantTx(this.sys(tenantId), async (tx) => {
      const t = await row<TopicRow>(tx, sql`select t.* from community_topic t join community_category c on c.id = t.category_id
        where t.id = ${id} and t.deleted_at is null and (c.portal_id is null or c.portal_id = ${portalId}) ${publicOnly ? sql`and c.visibility = 'public'` : sql``}
          and (t.status in ('OPEN', 'CLOSED') ${viewer ? sql`or (t.status = 'PENDING' and t.author_portal_user_id = ${viewer})` : sql``})`);
      if (!t) throw notFound('Topic not found');
      const rs = await rows<ReplyRow>(tx, sql`select * from community_reply where topic_id = ${id} and deleted_at is null and (status = 'PUBLISHED' ${viewer ? sql`or (status = 'PENDING' and author_portal_user_id = ${viewer})` : sql``}) order by is_best desc, created_at`);
      const myVotes = viewer ? await rows<{ target_id: string }>(tx, sql`select target_id from community_vote where actor_key = ${`p:${viewer}`} and ((target_type = 'topic' and target_id = ${id}) or (target_type = 'reply' and target_id = any(${pgArray(rs.map((r) => r.id))}::uuid[])))`) : [];
      const voted = new Set(myVotes.map((v) => v.target_id));
      return { ...presentTopic(t, viewer), voted: voted.has(id), replies: rs.map((r) => ({ ...presentReply(r, viewer), voted: voted.has(r.id) })) };
    });
  }

  /* ---------- posting (portal users) ---------- */

  private async throttle(tx: Tx, actor: Actor): Promise<void> {
    if (!actor.portalUserId) return;
    const n = await row<{ n: number }>(tx, sql`select (
      (select count(*) from community_topic where author_portal_user_id = ${actor.portalUserId} and created_at > now() - interval '1 hour') +
      (select count(*) from community_reply where author_portal_user_id = ${actor.portalUserId} and created_at > now() - interval '1 hour'))::int as n`);
    if ((n?.n ?? 0) >= POSTS_PER_HOUR) throw new ProblemException(429, 'Too Many Requests', 'You are posting too fast. Try again later.', undefined, 'rate-limited');
  }

  async createTopic(p: PortalPrincipal, input: unknown) {
    const b = parse(topicSchema, input);
    const a = portalActor(p);
    const ctx = this.sys(p.tenantId, p.portalUserId);
    const t = await this.dbs.withTenantTx(ctx, async (tx) => {
      const cat = await this.visibleCategory(tx, b.categoryId, p.portalId, false);
      await this.throttle(tx, a);
      const status = cat.requires_moderation ? 'PENDING' : 'OPEN';
      const created = await row<TopicRow>(tx, sql`insert into community_topic (tenant_id, title, body, category_id, portal_id, status, author_portal_user_id, author_name, created_by, updated_by)
        values (${p.tenantId}, ${b.title}, ${b.body}, ${b.categoryId}, ${p.portalId}, ${status}, ${p.portalUserId}, ${a.name},
          ${JSON.stringify({ source: 'PORTAL', name: a.name })}::jsonb, ${JSON.stringify({ source: 'PORTAL', name: a.name })}::jsonb) returning *`);
      await this.outbox.emit(tx, ctx, { type: 'community.topic_created', object: 'communityTopic', recordId: created!.id, payload: { status } });
      return created!;
    });
    if (t.status === 'PENDING') await this.notifyModerators(p.tenantId, 'community.pending', `New topic to review: ${t.title}`);
    return presentTopic(t, p.portalUserId);
  }

  async reply(tenantId: string, actor: Actor, topicId: string, input: unknown, portal?: { portalId: string; portalUserId: string }) {
    const b = parse(replySchema, input);
    const ctx = this.sys(tenantId, portal?.portalUserId);
    const out = await this.dbs.withTenantTx(ctx, async (tx) => {
      const t = await row<TopicRow & { requires_moderation: boolean }>(tx, sql`select t.*, c.requires_moderation from community_topic t join community_category c on c.id = t.category_id
        where t.id = ${topicId} and t.deleted_at is null ${portal ? sql`and (c.portal_id is null or c.portal_id = ${portal.portalId})` : sql``} for update of t`);
      if (!t || (portal && t.status !== 'OPEN')) throw notFound('Topic not found');
      if (t.status === 'CLOSED') throw conflict('This topic is closed');
      if (t.status !== 'OPEN') throw conflict('This topic is not open for replies');
      await this.throttle(tx, actor);
      const status = portal && t.requires_moderation ? 'PENDING' : 'PUBLISHED';
      const rep = await row<ReplyRow>(tx, sql`insert into community_reply (tenant_id, topic_id, body, status, author_portal_user_id, author_member_id, author_name, created_by, updated_by)
        values (${tenantId}, ${topicId}, ${b.body}, ${status}, ${actor.portalUserId}, ${actor.memberId}, ${actor.name},
          ${JSON.stringify({ source: portal ? 'PORTAL' : 'MANUAL', name: actor.name })}::jsonb, ${JSON.stringify({ source: portal ? 'PORTAL' : 'MANUAL', name: actor.name })}::jsonb) returning *`);
      if (status === 'PUBLISHED') await tx.execute(sql`update community_topic set reply_count = reply_count + 1, last_activity_at = now(), updated_at = now() where id = ${topicId}`);
      await this.outbox.emit(tx, ctx, { type: 'community.reply_created', object: 'communityReply', recordId: rep!.id, payload: { topicId, status } });
      return { rep: rep!, topic: t };
    });
    if (out.rep.status === 'PENDING') await this.notifyModerators(tenantId, 'community.pending', `New reply to review on: ${out.topic.title}`);
    else await this.notifyAuthor(tenantId, out.topic, actor);
    return presentReply(out.rep, portal?.portalUserId);
  }

  replyAsPortal(p: PortalPrincipal, topicId: string, input: unknown) {
    return this.reply(p.tenantId, portalActor(p), topicId, input, { portalId: p.portalId, portalUserId: p.portalUserId });
  }
  replyAsStaff(ctx: RequestContext, topicId: string, input: unknown) {
    return this.reply(ctx.tenantId, memberActor(ctx), topicId, input);
  }

  /** Votes toggle: voting twice removes the vote. Returns the new count. */
  async vote(tenantId: string, actor: Actor, target: { type: 'topic' | 'reply'; id: string }, portal?: { portalId: string; portalUserId: string }) {
    return this.dbs.withTenantTx(this.sys(tenantId, portal?.portalUserId), async (tx) => {
      await this.assertTargetVisible(tx, target, portal?.portalId);
      const removed = await tx.execute(sql`delete from community_vote where target_type = ${target.type} and target_id = ${target.id} and actor_key = ${actor.key}`);
      if (!removed.rowCount) await tx.execute(sql`insert into community_vote (tenant_id, target_type, target_id, actor_key) values (${tenantId}, ${target.type}, ${target.id}, ${actor.key})`);
      const table = sql.raw(target.type === 'topic' ? 'community_topic' : 'community_reply');
      const r = await row<{ upvotes: number }>(tx, sql`update ${table} set upvotes = (select count(*)::int from community_vote where target_type = ${target.type} and target_id = ${target.id}) where id = ${target.id} returning upvotes`);
      return { upvotes: r!.upvotes, voted: !removed.rowCount };
    });
  }

  private async assertTargetVisible(tx: Tx, target: { type: 'topic' | 'reply'; id: string }, portalId?: string): Promise<void> {
    const r = target.type === 'topic'
      ? await row(tx, sql`select 1 from community_topic t join community_category c on c.id = t.category_id where t.id = ${target.id} and t.deleted_at is null and t.status in ('OPEN', 'CLOSED') ${portalId ? sql`and (c.portal_id is null or c.portal_id = ${portalId})` : sql``}`)
      : await row(tx, sql`select 1 from community_reply r join community_topic t on t.id = r.topic_id join community_category c on c.id = t.category_id where r.id = ${target.id} and r.deleted_at is null and r.status = 'PUBLISHED' and t.status in ('OPEN', 'CLOSED') ${portalId ? sql`and (c.portal_id is null or c.portal_id = ${portalId})` : sql``}`);
    if (!r) throw notFound('Not found');
  }

  async flag(p: PortalPrincipal, target: { type: 'topic' | 'reply'; id: string }, input: unknown) {
    const b = parse(flagSchema, input);
    await this.dbs.withTenantTx(this.sys(p.tenantId, p.portalUserId), async (tx) => {
      await this.assertTargetVisible(tx, target, p.portalId);
      const ins = await tx.execute(sql`insert into community_flag (tenant_id, target_type, target_id, actor_key, reason) values (${p.tenantId}, ${target.type}, ${target.id}, ${`p:${p.portalUserId}`}, ${b.reason ?? null}) on conflict do nothing`);
      if (ins.rowCount) {
        const table = sql.raw(target.type === 'topic' ? 'community_topic' : 'community_reply');
        await tx.execute(sql`update ${table} set flag_count = flag_count + 1 where id = ${target.id}`);
      }
    });
    await this.notifyModerators(p.tenantId, 'community.flagged', 'A community post was reported');
    return { flagged: true };
  }

  /** Only the topic's author may choose the best answer from the portal; staff may always. */
  async markBest(tenantId: string, replyId: string, by: { portalUserId?: string; staff?: boolean }) {
    return this.dbs.withTenantTx(this.sys(tenantId, by.portalUserId), async (tx) => {
      const r = await row<{ id: string; topic_id: string; author_portal_user_id: string | null }>(tx, sql`select r.id, r.topic_id, t.author_portal_user_id from community_reply r join community_topic t on t.id = r.topic_id
        where r.id = ${replyId} and r.deleted_at is null and r.status = 'PUBLISHED' and t.deleted_at is null and t.status in ('OPEN', 'CLOSED') for update of t`);
      if (!r) throw notFound('Reply not found');
      if (!by.staff && r.author_portal_user_id !== by.portalUserId) throw forbidden('Only the person who asked can choose the best answer');
      await tx.execute(sql`update community_reply set is_best = false where topic_id = ${r.topic_id} and is_best`);
      await tx.execute(sql`update community_reply set is_best = true where id = ${replyId}`);
      await tx.execute(sql`update community_topic set best_reply_id = ${replyId}, updated_at = now() where id = ${r.topic_id}`);
      return { topicId: r.topic_id, bestReplyId: replyId };
    });
  }

  /* ---------- moderation (staff) ---------- */

  async queue(ctx: RequestContext) {
    return this.dbs.withTenantTx(ctx, async (tx) => {
      const topics = await rows<TopicRow>(tx, sql`select * from community_topic where deleted_at is null and (status = 'PENDING' or (flag_count > 0 and status <> 'HIDDEN')) order by created_at limit 200`);
      const replies = await rows<ReplyRow>(tx, sql`select * from community_reply where deleted_at is null and (status = 'PENDING' or (flag_count > 0 and status <> 'HIDDEN')) order by created_at limit 200`);
      return { topics: topics.map((t) => ({ ...presentTopic(t), flagCount: t.flag_count })), replies: replies.map((r) => ({ ...presentReply(r), flagCount: r.flag_count })) };
    });
  }

  async moderateTopic(ctx: RequestContext, id: string, action: 'approve' | 'hide' | 'pin' | 'unpin' | 'close' | 'reopen' | 'dismiss_flags') {
    const set = {
      approve: sql`status = 'OPEN', flag_count = 0`, hide: sql`status = 'HIDDEN'`, pin: sql`is_pinned = true`, unpin: sql`is_pinned = false`,
      close: sql`status = 'CLOSED'`, reopen: sql`status = 'OPEN'`, dismiss_flags: sql`flag_count = 0`,
    }[action];
    return this.dbs.withTenantTx(ctx, async (tx) => {
      const cur = await row<TopicRow>(tx, sql`select * from community_topic where id = ${id} and deleted_at is null for update`);
      if (!cur) throw notFound('Topic not found');
      if (action === 'approve' && cur.status !== 'PENDING') throw conflict('Only pending topics can be approved');
      if (action === 'dismiss_flags') await tx.execute(sql`update community_flag set resolved_at = now() where target_type = 'topic' and target_id = ${id} and resolved_at is null`);
      const r = await row<TopicRow>(tx, sql`update community_topic set ${set}, updated_at = now() where id = ${id} returning *`);
      await this.outbox.emit(tx, ctx, { type: `community.topic_${action}`, object: 'communityTopic', recordId: id, payload: {} });
      return presentTopic(r!);
    });
  }

  async moderateReply(ctx: RequestContext, id: string, action: 'approve' | 'hide' | 'dismiss_flags') {
    return this.dbs.withTenantTx(ctx, async (tx) => {
      const cur = await row<ReplyRow>(tx, sql`select * from community_reply where id = ${id} and deleted_at is null for update`);
      if (!cur) throw notFound('Reply not found');
      if (action === 'approve') {
        if (cur.status !== 'PENDING') throw conflict('Only pending replies can be approved');
        await tx.execute(sql`update community_topic set reply_count = reply_count + 1, last_activity_at = now() where id = ${cur.topic_id}`);
      }
      if (action === 'hide' && cur.status === 'PUBLISHED') await tx.execute(sql`update community_topic set reply_count = greatest(reply_count - 1, 0) where id = ${cur.topic_id}`);
      if (action === 'hide' && cur.is_best) await tx.execute(sql`update community_topic set best_reply_id = null where id = ${cur.topic_id} and best_reply_id = ${id}`);
      if (action === 'dismiss_flags') await tx.execute(sql`update community_flag set resolved_at = now() where target_type = 'reply' and target_id = ${id} and resolved_at is null`);
      const set = { approve: sql`status = 'PUBLISHED', flag_count = 0`, hide: sql`status = 'HIDDEN', is_best = false`, dismiss_flags: sql`flag_count = 0` }[action];
      const r = await row<ReplyRow>(tx, sql`update community_reply set ${set}, updated_at = now() where id = ${id} returning *`);
      return presentReply(r!);
    });
  }

  /** Raises a support ticket from a topic, on behalf of the person who asked, through SERVICE_PORTAL_PORT. */
  async escalate(ctx: RequestContext, topicId: string) {
    const t = await this.dbs.withTenantTx(ctx, async (tx) => {
      const topic = await row<TopicRow>(tx, sql`select * from community_topic where id = ${topicId} and deleted_at is null`);
      if (!topic) throw notFound('Topic not found');
      if (topic.ticket_id) throw conflict('This topic was already escalated');
      const author = topic.author_portal_user_id
        ? await row<{ person_id: string | null; company_id: string | null; locale: string; programme_ids: string[] }>(tx, sql`select person_id, company_id, locale, programme_ids from portal_user where id = ${topic.author_portal_user_id}`)
        : undefined;
      return { topic, author };
    });
    if (!this.tickets) throw new ProblemException(503, 'Service Unavailable', 'Tickets are not available yet', undefined, 'not-available');
    if (!t.author?.person_id) throw unprocessable('Only topics from customers linked to a contact can be turned into tickets');
    const ticket = await this.tickets.createTicket(
      { tenantId: ctx.tenantId, portalUserId: t.topic.author_portal_user_id!, contactId: t.author.person_id, accountId: t.author.company_id, programmeIds: t.author.programme_ids, level: 'contact', locale: t.author.locale },
      { subject: t.topic.title, description: `${t.topic.body ?? ''}\n\n(Escalated from community topic ${topicId})`, fileIds: [] },
    );
    await this.dbs.withTenantTx(ctx, async (tx) => {
      await tx.execute(sql`update community_topic set ticket_id = ${ticket.id}, updated_at = now() where id = ${topicId}`);
      await this.outbox.emit(tx, ctx, { type: 'community.topic_escalated', object: 'communityTopic', recordId: topicId, payload: { ticketId: ticket.id } });
    });
    return { topicId, ticketId: ticket.id, ticketNumber: ticket.number };
  }

  /* ---------- notifications ---------- */

  private async notifyModerators(tenantId: string, type: string, title: string): Promise<void> {
    try {
      const members = await this.dbs.withTenantTx(systemContext(tenantId), (tx) => rows<{ target_id: string }>(tx, sql`
        select distinct ra.target_id from role_assignment ra join role_permission_flag f on f.role_id = ra.role_id where ra.target_type = 'member' and f.flag = 'COMMUNITY_MODERATE'`));
      if (members.length) await this.notifications?.notify(tenantId, { memberIds: members.map((m) => m.target_id), type, title });
    } catch (e) {
      this.log.warn(`moderator notification failed: ${(e as Error).message}`);
    }
  }

  private async notifyAuthor(tenantId: string, topic: TopicRow, replier: Actor): Promise<void> {
    if (!topic.author_portal_user_id || topic.author_portal_user_id === replier.portalUserId) return;
    try {
      const u = await this.dbs.withTenantTx(systemContext(tenantId), (tx) => row<{ email: string; status: string }>(tx, sql`select email, status from portal_user where id = ${topic.author_portal_user_id}`));
      if (u?.status === 'active') await this.mail.send({ to: u.email, subject: `New reply: ${topic.title}`, text: `${replier.name} replied to your topic "${topic.title}".` });
    } catch (e) {
      this.log.warn(`author email failed: ${(e as Error).message}`);
    }
  }
}

export { portalActor, memberActor };
export type { Actor };
