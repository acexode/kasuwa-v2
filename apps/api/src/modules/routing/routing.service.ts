import { skillsWithLanguages, withinWorkingHours, type RoutingProfile } from './profile-routing';
import { Injectable, Logger, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { PermissionFlag, uuidv7 } from '@kasuwa/shared';
import { DbService, row, rows, toIso, type Tx } from '../../core/db/db.service';
import { OutboxService } from '../../core/events/outbox.service';
import { badRequest, notFound } from '../../core/http/problem';
import { PermissionService } from '../../core/permissions/permission.service';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { patchSchema } from '../channels/patch';
import { CHANNEL_KINDS } from '../channels/spi';
import { ConversationsService, type ConvRow } from '../inbox/conversations.service';
import { NotificationService } from '../notifications/notifications.service';

export const DEFAULT_CAPACITY = 3;

export const QueueInput = z.object({
  name: z.string().min(1).max(120),
  mode: z.enum(['PUSH', 'PULL']).default('PUSH'),
  requiredSkills: z.array(z.string().min(1)).default([]),
  channels: z.array(z.enum(CHANNEL_KINDS as [string, ...string[]])).default([]),
  overflowQueueId: z.string().uuid().nullish(),
  overflowAfterMinutes: z.number().int().min(1).max(10_000).nullish(),
  firstResponseMinutes: z.number().int().min(1).max(100_000).nullish(),
  nextResponseMinutes: z.number().int().min(1).max(100_000).nullish(),
  businessCalendarId: z.string().uuid().nullish(),
  isDefault: z.boolean().default(false),
  programmeId: z.string().uuid().nullish(),
  memberIds: z.array(z.string().uuid()).optional(),
  routingStrategy: z.enum(['LONGEST_IDLE', 'SKILLS_FIRST', 'ROUND_ROBIN', 'ACCOUNT_OWNER']).default('LONGEST_IDLE'),
  callbackAfterSeconds: z.number().int().min(0).max(86_400).nullish(),
  voicemailAfterSeconds: z.number().int().min(0).max(86_400).nullish(),
  slTargetPct: z.number().int().min(1).max(100).default(80),
  slTargetSeconds: z.number().int().min(1).max(3_600).default(20),
  menuKey: z.string().regex(/^[0-9*#]$/).nullish(),
});

type QueueRow = {
  id: string; programme_id: string | null; name: string; mode: 'PUSH' | 'PULL'; required_skills: string[]; channels: string[]; overflow_queue_id: string | null;
  overflow_after_minutes: number | null; first_response_minutes: number | null; next_response_minutes: number | null; business_calendar_id: string | null; is_default: boolean; created_at: string;
  routing_strategy: string; callback_after_seconds: number | null; voicemail_after_seconds: number | null; sl_target_pct: number; sl_target_seconds: number; menu_key: string | null;
};

const presentQueue = (q: QueueRow, memberIds?: string[]) => ({
  id: q.id, name: q.name, mode: q.mode, requiredSkills: q.required_skills, channels: q.channels, overflowQueueId: q.overflow_queue_id, overflowAfterMinutes: q.overflow_after_minutes,
  firstResponseMinutes: q.first_response_minutes, nextResponseMinutes: q.next_response_minutes, businessCalendarId: q.business_calendar_id, isDefault: q.is_default,
  programmeId: q.programme_id, createdAt: toIso(q.created_at),
  routingStrategy: q.routing_strategy, callbackAfterSeconds: q.callback_after_seconds, voicemailAfterSeconds: q.voicemail_after_seconds, slTargetPct: q.sl_target_pct, slTargetSeconds: q.sl_target_seconds, menuKey: q.menu_key, ...(memberIds ? { memberIds } : {}),
});

export type Presence = 'ONLINE' | 'AWAY' | 'OFFLINE';
export type Candidate = { memberId: string; skills: string[]; capacity: Record<string, number>; used: number; lastAssignedAt: number };

/** Pure: picks the least-loaded eligible agent. Exported for unit tests. */
export function pickAgent(cands: Candidate[], channel: string, needSkills: string[]): string | null {
  const eligible = cands
    .filter((c) => needSkills.every((s) => c.skills.includes(s)))
    .map((c) => ({ c, cap: c.capacity[channel] ?? DEFAULT_CAPACITY }))
    .filter((x) => x.c.used < x.cap);
  if (!eligible.length) return null;
  eligible.sort((a, b) => a.c.used / a.cap - b.c.used / b.cap || a.c.lastAssignedAt - b.c.lastAssignedAt);
  return eligible[0]!.c.memberId;
}

@Injectable()
export class RoutingService {
  private readonly log = new Logger(RoutingService.name);
  constructor(
    private readonly db: DbService,
    private readonly perms: PermissionService,
    private readonly outbox: OutboxService,
    private readonly convs: ConversationsService,
    @Optional() private readonly notifications?: NotificationService,
  ) {}

  // ---- queues ------------------------------------------------------------------------------------------------------

  async listQueues(ctx: RequestContext) {
    return this.db.withTenantTx(ctx, async (tx) => {
      const qs = await rows<QueueRow>(tx, sql`select * from routing_queue order by is_default desc, name`);
      const ms = await rows<{ queue_id: string; member_id: string }>(tx, sql`select queue_id, member_id from routing_queue_member`);
      const open = await rows<{ queue_id: string; n: string }>(tx, sql`select queue_id, count(*) n from conversation where status = 'OPEN' and assignee_id is null and queue_id is not null and deleted_at is null group by queue_id`);
      return qs.map((q) => ({ ...presentQueue(q, ms.filter((m) => m.queue_id === q.id).map((m) => m.member_id)), waiting: Number(open.find((o) => o.queue_id === q.id)?.n ?? 0) }));
    });
  }

  async createQueue(ctx: RequestContext, raw: unknown) {
    this.perms.assertFlag(ctx, PermissionFlag.ROUTING_MANAGE);
    const i = QueueInput.parse(raw);
    return this.db.withTenantTx(ctx, async (tx) => {
      if (i.isDefault) await tx.execute(sql`update routing_queue set is_default = false where is_default`);
      const q = await row<QueueRow>(tx, sql`insert into routing_queue (id, tenant_id, programme_id, name, mode, required_skills, channels, overflow_queue_id, overflow_after_minutes, first_response_minutes, next_response_minutes, business_calendar_id, is_default, routing_strategy, callback_after_seconds, voicemail_after_seconds, sl_target_pct, sl_target_seconds, menu_key)
        values (${uuidv7()}, ${ctx.tenantId}, ${i.programmeId ?? null}, ${i.name}, ${i.mode}, ${JSON.stringify(i.requiredSkills)}::jsonb, ${JSON.stringify(i.channels)}::jsonb, ${i.overflowQueueId ?? null},
                ${i.overflowAfterMinutes ?? null}, ${i.firstResponseMinutes ?? null}, ${i.nextResponseMinutes ?? null}, ${i.businessCalendarId ?? null}, ${i.isDefault},
                ${i.routingStrategy}, ${i.callbackAfterSeconds ?? null}, ${i.voicemailAfterSeconds ?? null}, ${i.slTargetPct}, ${i.slTargetSeconds}, ${i.menuKey ?? null}) returning *`);
      if (i.memberIds) await this.setMembersTx(tx, ctx.tenantId, q!.id, i.memberIds);
      return presentQueue(q!, i.memberIds ?? []);
    });
  }

  async updateQueue(ctx: RequestContext, id: string, raw: unknown) {
    this.perms.assertFlag(ctx, PermissionFlag.ROUTING_MANAGE);
    const i = patchSchema(QueueInput).parse(raw) as Partial<z.infer<typeof QueueInput>>;
    return this.db.withTenantTx(ctx, async (tx) => {
      const cur = await row<QueueRow>(tx, sql`select * from routing_queue where id = ${id}`);
      if (!cur) throw notFound('Queue not found');
      if (i.overflowQueueId === id) throw badRequest('A queue cannot overflow to itself');
      if (i.isDefault) await tx.execute(sql`update routing_queue set is_default = false where is_default and id <> ${id}`);
      const pick = <T>(v: T | undefined, d: T): T => (v === undefined ? d : v);
      const q = await row<QueueRow>(tx, sql`update routing_queue set name = ${pick(i.name, cur.name)}, mode = ${pick(i.mode, cur.mode)}, required_skills = ${JSON.stringify(pick(i.requiredSkills, cur.required_skills))}::jsonb,
          channels = ${JSON.stringify(pick(i.channels, cur.channels))}::jsonb, overflow_queue_id = ${pick(i.overflowQueueId, cur.overflow_queue_id)}, overflow_after_minutes = ${pick(i.overflowAfterMinutes, cur.overflow_after_minutes)},
          first_response_minutes = ${pick(i.firstResponseMinutes, cur.first_response_minutes)}, next_response_minutes = ${pick(i.nextResponseMinutes, cur.next_response_minutes)},
          business_calendar_id = ${pick(i.businessCalendarId, cur.business_calendar_id)}, is_default = ${pick(i.isDefault, cur.is_default)},
          routing_strategy = ${pick(i.routingStrategy, cur.routing_strategy)}, callback_after_seconds = ${pick(i.callbackAfterSeconds, cur.callback_after_seconds)}, voicemail_after_seconds = ${pick(i.voicemailAfterSeconds, cur.voicemail_after_seconds)},
          sl_target_pct = ${pick(i.slTargetPct, cur.sl_target_pct)}, sl_target_seconds = ${pick(i.slTargetSeconds, cur.sl_target_seconds)}, menu_key = ${pick(i.menuKey, cur.menu_key)} where id = ${id} returning *`);
      if (i.memberIds) await this.setMembersTx(tx, ctx.tenantId, id, i.memberIds);
      const ms = await rows<{ member_id: string }>(tx, sql`select member_id from routing_queue_member where queue_id = ${id}`);
      return presentQueue(q!, ms.map((m) => m.member_id));
    });
  }

  async deleteQueue(ctx: RequestContext, id: string): Promise<void> {
    this.perms.assertFlag(ctx, PermissionFlag.ROUTING_MANAGE);
    await this.db.withTenantTx(ctx, async (tx) => {
      const r = await row<{ id: string }>(tx, sql`delete from routing_queue where id = ${id} returning id`);
      if (!r) throw notFound('Queue not found');
    });
  }

  private async setMembersTx(tx: Tx, tenantId: string, queueId: string, memberIds: string[]): Promise<void> {
    await tx.execute(sql`delete from routing_queue_member where queue_id = ${queueId}`);
    for (const m of [...new Set(memberIds)]) {
      await tx.execute(sql`insert into routing_queue_member (tenant_id, queue_id, member_id) select ${tenantId}, ${queueId}, id from tenant_member where id = ${m} on conflict do nothing`);
    }
  }

  // ---- agent profile and presence ----------------------------------------------------------------------------------

  async profile(ctx: RequestContext, memberId = ctx.memberId) {
    if (!memberId) throw badRequest('No member in this context');
    return this.db.withTenantTx(ctx, async (tx) => {
      const p = await row<{ presence: Presence; skills: string[]; capacity: Record<string, number>; presence_at: string }>(tx, sql`select presence, skills, capacity, presence_at from agent_routing_profile where member_id = ${memberId}`);
      const open = await rows<{ channel: string; n: string }>(tx, sql`select channel, count(*) n from conversation where assignee_id = ${memberId} and status = 'OPEN' and deleted_at is null group by channel`);
      const openByChannel = Object.fromEntries(open.map((o) => [o.channel, Number(o.n)]));
      // `openConversations` and `openByChannel` let the inbox show load against the per-channel limits without a second call.
      return { memberId, presence: p?.presence ?? 'OFFLINE', skills: p?.skills ?? [], capacity: p?.capacity ?? {}, presenceAt: p ? toIso(p.presence_at) : null, openConversations: Object.values(openByChannel).reduce((a, b) => a + b, 0), openByChannel };
    });
  }

  async listProfiles(ctx: RequestContext) {
    return this.db.withTenantTx(ctx, async (tx) => {
      const rs = await rows<{ member_id: string; name: string | null; presence: Presence; skills: string[]; capacity: Record<string, number>; open: string }>(tx, sql`
        select tm.id as member_id, u.name, coalesce(p.presence, 'OFFLINE') as presence, coalesce(p.skills, '[]'::jsonb) as skills, coalesce(p.capacity, '{}'::jsonb) as capacity,
          (select count(*) from conversation c where c.assignee_id = tm.id and c.status = 'OPEN' and c.deleted_at is null) as open
        from tenant_member tm join "user" u on u.id = tm.user_id left join agent_routing_profile p on p.member_id = tm.id order by u.name`);
      return rs.map((r) => ({ memberId: r.member_id, name: r.name, presence: r.presence, skills: r.skills, capacity: r.capacity, openConversations: Number(r.open) }));
    });
  }

  /** Agents set their own presence; skills and capacity need ROUTING_MANAGE. Going online drains the waiting queues. */
  async updateProfile(ctx: RequestContext, memberId: string, raw: unknown) {
    const i = z.object({ presence: z.enum(['ONLINE', 'AWAY', 'OFFLINE']).optional(), skills: z.array(z.string().min(1)).optional(), capacity: z.record(z.string(), z.number().int().min(0).max(50)).optional() }).parse(raw);
    if ((i.skills || i.capacity || memberId !== ctx.memberId) && !this.perms.hasFlag(ctx, PermissionFlag.ROUTING_MANAGE)) this.perms.assertFlag(ctx, PermissionFlag.ROUTING_MANAGE);
    await this.db.withTenantTx(ctx, async (tx) => {
      const m = await row<{ id: string }>(tx, sql`select id from tenant_member where id = ${memberId}`);
      if (!m) throw notFound('Member not found');
      await tx.execute(sql`insert into agent_routing_profile (tenant_id, member_id, presence, skills, capacity, presence_at)
        values (${ctx.tenantId}, ${memberId}, ${i.presence ?? 'OFFLINE'}, ${JSON.stringify(i.skills ?? [])}::jsonb, ${JSON.stringify(i.capacity ?? { WHATSAPP: 3, SMS: 3, WEBCHAT: 3, MESSENGER: 3, INSTAGRAM: 3, TELEGRAM: 3 })}::jsonb, now())
        on conflict (tenant_id, member_id) do update set
          presence = coalesce(${i.presence ?? null}::text, agent_routing_profile.presence),
          skills = coalesce(${i.skills ? JSON.stringify(i.skills) : null}::jsonb, agent_routing_profile.skills),
          capacity = coalesce(${i.capacity ? JSON.stringify(i.capacity) : null}::jsonb, agent_routing_profile.capacity),
          presence_at = case when ${i.presence ?? null}::text is null then agent_routing_profile.presence_at else now() end`);
    });
    if (i.presence === 'ONLINE') await this.drain(systemContext(ctx.tenantId));
    return this.profile(ctx, memberId);
  }

  // ---- routing -----------------------------------------------------------------------------------------------------

  /** Picks the queue for a new conversation: channel-specific queues win over the default queue. */
  async selectQueue(tx: Tx, conv: Pick<ConvRow, 'channel' | 'programme_id'>): Promise<QueueRow | null> {
    const qs = await rows<QueueRow>(tx, sql`select * from routing_queue where (programme_id is null or programme_id is not distinct from ${conv.programme_id}) and
        (channels = '[]'::jsonb or channels ? ${conv.channel}) order by (channels <> '[]'::jsonb) desc, is_default desc, created_at limit 1`);
    return qs[0] ?? null;
  }

  private skillsOf(conv: ConvRow & { custom?: { skills?: string[] } }): string[] {
    return [...(conv.language ? [conv.language] : []), ...((conv.custom?.skills as string[] | undefined) ?? [])];
  }

  private async candidates(tx: Tx, queueId: string, channel: string): Promise<Candidate[]> {
    const rs = await rows<{ member_id: string; skills: string[]; capacity: Record<string, number>; used: string; last: string | null; profile: RoutingProfile | null; time_zone: string }>(tx, sql`
      select p.member_id, p.skills, p.capacity, u.preferences -> 'profile' as profile, u.time_zone,
        (select count(*) from conversation c where c.assignee_id = p.member_id and c.status = 'OPEN' and c.channel = ${channel} and c.deleted_at is null) as used,
        (select max(c.updated_at) from conversation c where c.assignee_id = p.member_id and c.handled_by = 'HUMAN') as last
      from agent_routing_profile p join routing_queue_member qm on qm.member_id = p.member_id and qm.queue_id = ${queueId}
        join tenant_member tm on tm.id = p.member_id join "user" u on u.id = tm.user_id where p.presence = 'ONLINE'`);
    // Profile languages count as skills; members outside their stated working hours are not offered new work.
    return rs.filter((r) => withinWorkingHours(r.profile, r.time_zone)).map((r) => ({ memberId: r.member_id, skills: skillsWithLanguages(r.skills, r.profile), capacity: r.capacity, used: Number(r.used), lastAssignedAt: r.last ? new Date(toIso(r.last)).getTime() : 0 }));
  }

  /** Assigns or queues a conversation. PUSH queues pick an agent now; PULL queues just wait for `pull`. */
  async route(ctx: RequestContext, conversationId: string): Promise<{ assigneeId: string | null; queueId: string | null; queued: boolean }> {
    const res = await this.db.withTenantTx(ctx, async (tx) => {
      const conv = await row<ConvRow & { custom: { skills?: string[] } }>(tx, sql`select * from conversation where id = ${conversationId} and deleted_at is null for update`);
      if (!conv) throw notFound('Conversation not found');
      if (conv.assignee_id || conv.status === 'DONE') return { assigneeId: conv.assignee_id, queueId: conv.queue_id, queued: false, conv, event: null as null | string };
      const q = conv.queue_id ? await row<QueueRow>(tx, sql`select * from routing_queue where id = ${conv.queue_id}`) : await this.selectQueue(tx, conv);
      if (!q) return { assigneeId: null, queueId: null, queued: false, conv, event: null };
      let assignee: string | null = null;
      if (q.mode === 'PUSH') assignee = pickAgent(await this.candidates(tx, q.id, conv.channel), conv.channel, [...q.required_skills, ...this.skillsOf(conv)]);
      await tx.execute(sql`update conversation set queue_id = ${q.id}, assignee_id = ${assignee}, handled_by = case when ${assignee}::uuid is not null then 'HUMAN' else handled_by end,
          queued_at = case when ${assignee}::uuid is null then coalesce(queued_at, now()) else null end, updated_at = now() where id = ${conversationId}`);
      if (assignee) await this.outbox.emit(tx, ctx, { type: 'conversation.assigned', object: 'conversation', recordId: conversationId, payload: { conversationId, assigneeId: assignee, queueId: q.id, by: 'routing', programmeId: conv.programme_id } });
      // SLA clocks start when the conversation lands in a queue.
      if (!conv.first_response_due_at && !conv.first_responded_at) {
        const due = await this.convs.dueAt(ctx, tx, q.id, 'first', new Date());
        if (due) await tx.execute(sql`update conversation set first_response_due_at = ${due.toISOString()} where id = ${conversationId}`);
      }
      return { assigneeId: assignee, queueId: q.id, queued: !assignee, conv, event: assignee };
    });
    if (res.assigneeId && res.event) await this.afterAssign(ctx, res.conv, res.assigneeId);
    return { assigneeId: res.assigneeId, queueId: res.queueId, queued: res.queued };
  }

  private async afterAssign(ctx: RequestContext, conv: ConvRow, memberId: string): Promise<void> {
    await this.convs.publish(ctx, conv, 'conversation', { change: 'assigned', assigneeId: memberId });
    try {
      await this.notifications?.notify(ctx.tenantId, { memberIds: [memberId], type: 'conversation.assigned', title: 'New conversation assigned', body: conv.subject, link: `/inbox?conversation=${conv.id}` });
    } catch (e) {
      this.log.warn(`assignment notification failed: ${(e as Error).message}`);
    }
  }

  /** Explicit assignment (agent claim, transfer to agent or queue, workflow action). Assigning to an agent ignores capacity. */
  async assign(ctx: RequestContext, conversationId: string, to: { memberId?: string | null; queueId?: string | null }): Promise<ConvRow> {
    await this.perms.assertObject(ctx, 'conversation', 'update');
    const conv = await this.db.withTenantTx(ctx, async (tx) => {
      const c = await this.convs.rowOf(tx, conversationId);
      if (to.memberId) {
        const m = await row<{ id: string }>(tx, sql`select id from tenant_member where id = ${to.memberId}`);
        if (!m) throw badRequest('Unknown agent');
        await tx.execute(sql`update conversation set assignee_id = ${to.memberId}, handled_by = 'HUMAN', queued_at = null, status = case when status = 'DONE' then status else 'OPEN' end, updated_at = now() where id = ${c.id}`);
        await tx.execute(sql`update chatbot_session set status = 'HANDED_OFF', updated_at = now() where conversation_id = ${c.id} and status = 'ACTIVE'`);
      } else if (to.queueId) {
        const q = await row<{ id: string }>(tx, sql`select id from routing_queue where id = ${to.queueId}`);
        if (!q) throw badRequest('Unknown queue');
        await tx.execute(sql`update conversation set assignee_id = null, queue_id = ${to.queueId}, handled_by = 'UNASSIGNED', queued_at = now(), updated_at = now() where id = ${c.id}`);
      } else {
        await tx.execute(sql`update conversation set assignee_id = null, handled_by = 'UNASSIGNED', queued_at = coalesce(queued_at, now()), updated_at = now() where id = ${c.id}`);
      }
      await this.outbox.emit(tx, ctx, { type: 'conversation.assigned', object: 'conversation', recordId: c.id, payload: { conversationId: c.id, assigneeId: to.memberId ?? null, queueId: to.queueId ?? c.queue_id, by: ctx.actor.type, programmeId: c.programme_id } });
      return (await this.convs.rowOf(tx, c.id));
    });
    if (to.memberId) await this.afterAssign(ctx, conv, to.memberId);
    else {
      await this.convs.publish(ctx, conv, 'conversation', { change: 'queued' });
      if (to.queueId) await this.route(systemContext(ctx.tenantId), conv.id);
    }
    return conv;
  }

  /** Gives waiting conversations to agents who now have room (presence went online, a conversation was closed). */
  async drain(ctx: RequestContext): Promise<number> {
    const waiting = await this.db.withTenantTx(ctx, (tx) => rows<{ id: string }>(tx, sql`
      select c.id from conversation c join routing_queue q on q.id = c.queue_id where c.assignee_id is null and c.status = 'OPEN' and c.deleted_at is null and q.mode = 'PUSH' order by c.queued_at nulls last limit 100`));
    let n = 0;
    for (const w of waiting) {
      const r = await this.route(ctx, w.id);
      if (r.assigneeId) n++;
    }
    return n;
  }

  /** Pull mode: the agent takes the oldest waiting conversation they have capacity and skills for. */
  async pull(ctx: RequestContext, queueId?: string): Promise<ConvRow | null> {
    const me = ctx.memberId;
    if (!me) throw badRequest('Only agents can pull');
    const claimed = await this.db.withTenantTx(ctx, async (tx) => {
      const prof = await row<{ skills: string[]; capacity: Record<string, number>; presence: Presence; profile: RoutingProfile | null }>(tx, sql`select p.skills, p.capacity, p.presence, u.preferences -> 'profile' as profile from agent_routing_profile p join tenant_member tm on tm.id = p.member_id join "user" u on u.id = tm.user_id where p.member_id = ${me}`);
      if (prof) prof.skills = skillsWithLanguages(prof.skills, prof.profile);
      if (!prof || prof.presence !== 'ONLINE') throw badRequest('Set your presence to online to pull conversations');
      const waiting = await rows<ConvRow & { custom: { skills?: string[] } }>(tx, sql`
        select c.* from conversation c join routing_queue_member qm on qm.queue_id = c.queue_id and qm.member_id = ${me}
        where c.assignee_id is null and c.status = 'OPEN' and c.deleted_at is null ${queueId ? sql`and c.queue_id = ${queueId}` : sql``} order by c.queued_at nulls last, c.created_at limit 50 for update of c skip locked`);
      for (const c of waiting) {
        const used = Number((await row<{ n: string }>(tx, sql`select count(*) n from conversation where assignee_id = ${me} and status = 'OPEN' and channel = ${c.channel} and deleted_at is null`))!.n);
        const q = await row<QueueRow>(tx, sql`select * from routing_queue where id = ${c.queue_id}`);
        const need = [...(q?.required_skills ?? []), ...this.skillsOf(c)];
        if (used >= (prof.capacity[c.channel] ?? DEFAULT_CAPACITY) || !need.every((s) => prof.skills.includes(s))) continue;
        await tx.execute(sql`update conversation set assignee_id = ${me}, handled_by = 'HUMAN', queued_at = null, updated_at = now() where id = ${c.id}`);
        await this.outbox.emit(tx, ctx, { type: 'conversation.assigned', object: 'conversation', recordId: c.id, payload: { conversationId: c.id, assigneeId: me, queueId: c.queue_id, by: 'pull', programmeId: c.programme_id } });
        return c;
      }
      return null;
    });
    if (claimed) await this.convs.publish(ctx, claimed, 'conversation', { change: 'assigned', assigneeId: me });
    return claimed;
  }

  /** Waiting too long: move to the overflow queue and route again. */
  async overflow(ctx: RequestContext): Promise<number> {
    const due = await this.db.withTenantTx(ctx, (tx) => rows<{ id: string; target: string }>(tx, sql`
      select c.id, q.overflow_queue_id as target from conversation c join routing_queue q on q.id = c.queue_id
      where c.assignee_id is null and c.status = 'OPEN' and c.deleted_at is null and q.overflow_queue_id is not null and q.overflow_after_minutes is not null
        and c.queued_at < now() - (q.overflow_after_minutes || ' minutes')::interval limit 100`));
    for (const d of due) {
      await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`update conversation set queue_id = ${d.target}, queued_at = now(), updated_at = now() where id = ${d.id}`));
      await this.route(ctx, d.id);
    }
    return due.length;
  }
}
