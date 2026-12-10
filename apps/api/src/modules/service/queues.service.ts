import { Injectable } from '@nestjs/common';
import { evaluateFilter, type Filter } from '@kasuwa/shared';
import { sql } from 'drizzle-orm';
import { DbService, row, rows, toIso, type Tx } from '../../core/db/db.service';
import { badRequest, notFound } from '../../core/http/problem';
import type { RequestContext } from '../../core/request-context/request-context';
import { chooseMember, type AssignMode, type Candidate } from './rules';

type MemberRow = { id: string; queue_id: string; member_id: string; skills: string[]; is_active: boolean; last_assigned_at: string | null; created_at: string; name: string | null; email: string | null };
const memberView = (m: MemberRow) => ({ id: m.id, queueId: m.queue_id, memberId: m.member_id, skills: m.skills, isActive: m.is_active, lastAssignedAt: m.last_assigned_at ? toIso(m.last_assigned_at) : null, name: m.name, email: m.email });

type RuleRow = { id: string; name: string; criteria: Filter; queue_id: string; position: number; is_active: boolean };
const ruleView = (r: RuleRow) => ({ id: r.id, name: r.name, criteria: r.criteria, queueId: r.queue_id, position: r.position, isActive: r.is_active });

/** Queue membership, routing rules and the assignment engine. Queues themselves are the `ticketQueue` standard object. */
@Injectable()
export class QueuesService {
  constructor(private readonly db: DbService) {}

  private async assertQueue(tx: Tx, id: string): Promise<void> {
    if (!(await row(tx, sql`select 1 from ticket_queue where id = ${id} and deleted_at is null`))) throw notFound('Queue not found');
  }

  /** Everyone a ticket can be handed to, with how many tickets they already hold (the Assign menu shows the load). */
  async assignees(ctx: RequestContext) {
    return this.db.withTenantTx(ctx, async (tx) =>
      (await rows<{ member_id: string; name: string; open_tickets: number }>(tx, sql`
        select tm.id as member_id, u.name,
          (select count(*)::int from ticket t where t.assignee_id = tm.id and t.deleted_at is null and t.status in ('new', 'open', 'pending', 'on_hold')) as open_tickets
        from tenant_member tm join "user" u on u.id = tm.user_id order by u.name`)).map((m) => ({ memberId: m.member_id, name: m.name, openTickets: m.open_tickets })),
    );
  }

  /**
   * Per-queue health for the tickets page. "At risk" means not yet breached and due within two hours (the window the SLA
   * pill turns amber); "waiting" is every open ticket in the queue.
   */
  async health(ctx: RequestContext, now = new Date()) {
    return this.db.withTenantTx(ctx, async (tx) => {
      const nowIso = now.toISOString();
      const soon = new Date(now.getTime() + 2 * 3600_000).toISOString();
      const open = sql`t.deleted_at is null and t.status in ('new', 'open', 'pending', 'on_hold') and t.merged_into_id is null`;
      const late = sql`(t.sla_breached or t.resolution_due_at < ${nowIso}::timestamptz)`;
      const qs = await rows<{ queue_id: string; name: string; waiting: number; at_risk: number; breached: number }>(tx, sql`
        select q.id as queue_id, q.name,
          count(t.id)::int as waiting,
          count(t.id) filter (where not ${late} and t.resolution_due_at <= ${soon}::timestamptz)::int as at_risk,
          count(t.id) filter (where ${late})::int as breached
        from ticket_queue q left join ticket t on t.queue_id = q.id and ${open}
        where q.deleted_at is null group by q.id, q.name, q.position, q.created_at order by q.position, q.created_at`);
      const oldest = await row<{ minutes: number | null }>(tx, sql`
        select floor(extract(epoch from (${nowIso}::timestamptz - min(t.resolution_due_at))) / 60)::int as minutes
        from ticket t where ${open} and t.resolution_due_at < ${nowIso}::timestamptz`);
      const median = await row<{ minutes: number | null }>(tx, sql`
        select round(percentile_cont(0.5) within group (order by extract(epoch from (t.first_response_at - t.created_at)) / 60))::int as minutes
        from ticket t where t.deleted_at is null and t.first_response_at is not null and t.first_response_at >= date_trunc('day', ${nowIso}::timestamptz)`);
      return {
        queues: qs.map((q) => ({ queueId: q.queue_id, name: q.name, waiting: q.waiting, atRisk: q.at_risk, breached: q.breached })),
        oldestBreachMinutes: oldest?.minutes ?? null,
        medianFirstReplyMinutesToday: median?.minutes ?? null,
      };
    });
  }

  async listMembers(ctx: RequestContext, queueId: string) {
    return this.db.withTenantTx(ctx, async (tx) => {
      await this.assertQueue(tx, queueId);
      return (await rows<MemberRow>(tx, sql`select qm.*, u.name, u.email from ticket_queue_member qm
        join tenant_member tm on tm.id = qm.member_id join "user" u on u.id = tm.user_id where qm.queue_id = ${queueId} order by u.name`)).map(memberView);
    });
  }

  async upsertMember(ctx: RequestContext, queueId: string, input: { memberId: string; skills?: string[]; isActive?: boolean }) {
    return this.db.withTenantTx(ctx, async (tx) => {
      const q = await row<{ programme_id: string | null }>(tx, sql`select programme_id from ticket_queue where id = ${queueId} and deleted_at is null`);
      if (!q) throw notFound('Queue not found');
      if (!(await row(tx, sql`select 1 from tenant_member where id = ${input.memberId}`))) throw badRequest('Unknown member', [{ field: 'memberId', message: 'Not a member of this workspace' }]);
      const skills = JSON.stringify((input.skills ?? []).map((s) => s.trim()).filter(Boolean));
      const m = await row<MemberRow>(tx, sql`insert into ticket_queue_member (tenant_id, programme_id, queue_id, member_id, skills, is_active)
        values (${ctx.tenantId}, ${q.programme_id}, ${queueId}, ${input.memberId}, ${skills}::jsonb, ${input.isActive ?? true})
        on conflict (queue_id, member_id) do update set skills = case when ${input.skills === undefined} then ticket_queue_member.skills else excluded.skills end,
          is_active = ${input.isActive ?? true}
        returning *, null::text as name, null::text as email`);
      return memberView(m!);
    });
  }

  async removeMember(ctx: RequestContext, queueId: string, memberId: string): Promise<void> {
    await this.db.withTenantTx(ctx, async (tx) => {
      const r = await tx.execute(sql`delete from ticket_queue_member where queue_id = ${queueId} and member_id = ${memberId}`);
      if (!r.rowCount) throw notFound('Member is not in this queue');
    });
  }

  // ---- routing rules ------------------------------------------------------------------------------------------

  async listRules(ctx: RequestContext) {
    return this.db.withTenantTx(ctx, async (tx) => (await rows<RuleRow>(tx, sql`select * from ticket_routing_rule order by position, created_at`)).map(ruleView));
  }

  async createRule(ctx: RequestContext, input: { name: string; criteria?: Filter; queueId: string; position?: number; isActive?: boolean }) {
    return this.db.withTenantTx(ctx, async (tx) => {
      await this.assertQueue(tx, input.queueId).catch(() => { throw badRequest('Unknown queue', [{ field: 'queueId', message: 'Not found' }]); });
      const r = await row<RuleRow>(tx, sql`insert into ticket_routing_rule (tenant_id, name, criteria, queue_id, position, is_active)
        values (${ctx.tenantId}, ${input.name}, ${JSON.stringify(input.criteria ?? {})}::jsonb, ${input.queueId}, ${input.position ?? 0}, ${input.isActive ?? true}) returning *`);
      return ruleView(r!);
    });
  }

  async updateRule(ctx: RequestContext, id: string, input: { name?: string; criteria?: Filter; queueId?: string; position?: number; isActive?: boolean }) {
    return this.db.withTenantTx(ctx, async (tx) => {
      const cur = await row<RuleRow>(tx, sql`select * from ticket_routing_rule where id = ${id}`);
      if (!cur) throw notFound('Rule not found');
      if (input.queueId) await this.assertQueue(tx, input.queueId).catch(() => { throw badRequest('Unknown queue', [{ field: 'queueId', message: 'Not found' }]); });
      const r = await row<RuleRow>(tx, sql`update ticket_routing_rule set name = ${input.name ?? cur.name}, criteria = ${JSON.stringify(input.criteria ?? cur.criteria)}::jsonb,
        queue_id = ${input.queueId ?? cur.queue_id}, position = ${input.position ?? cur.position}, is_active = ${input.isActive ?? cur.is_active} where id = ${id} returning *`);
      return ruleView(r!);
    });
  }

  async deleteRule(ctx: RequestContext, id: string): Promise<void> {
    await this.db.withTenantTx(ctx, async (tx) => {
      const r = await tx.execute(sql`delete from ticket_routing_rule where id = ${id}`);
      if (!r.rowCount) throw notFound('Rule not found');
    });
  }

  // ---- engine -------------------------------------------------------------------------------------------------

  /** Queue for a new ticket: explicit queue, first matching routing rule, then the default queue. */
  async routeQueue(tx: Tx, record: Record<string, unknown>): Promise<string | null> {
    if (record.queueId) return record.queueId as string;
    for (const r of await rows<RuleRow>(tx, sql`select * from ticket_routing_rule where is_active order by position, created_at`)) {
      if (evaluateFilter(r.criteria, record)) return r.queue_id;
    }
    const def = await row<{ id: string }>(tx, sql`select id from ticket_queue where is_default and deleted_at is null order by created_at limit 1`);
    if (def) return def.id;
    const s = await row<{ default_queue_id: string | null }>(tx, sql`select default_queue_id from service_settings`);
    return s?.default_queue_id ?? null;
  }

  /**
   * Picks and books an assignee for the queue. The queue row is locked so two tickets arriving together cannot both pick the
   * same "next" member. Returns null for manual queues or when nobody qualifies.
   */
  async pickAssignee(tx: Tx, queueId: string): Promise<string | null> {
    const q = await row<{ assignment_mode: AssignMode; required_skills: string[] }>(tx, sql`select assignment_mode, required_skills from ticket_queue where id = ${queueId} and deleted_at is null for update`);
    if (!q || q.assignment_mode === 'manual') return null;
    const members = await rows<{ member_id: string; skills: string[]; is_active: boolean; last_assigned_at: string | null; open_count: number }>(tx, sql`
      select qm.member_id, qm.skills, qm.is_active, qm.last_assigned_at,
        (select count(*)::int from ticket t where t.assignee_id = qm.member_id and t.deleted_at is null and t.status in ('new', 'open', 'pending', 'on_hold')) as open_count
      from ticket_queue_member qm where qm.queue_id = ${queueId}`);
    const candidates: Candidate[] = members.map((m) => ({ memberId: m.member_id, skills: m.skills, isActive: m.is_active, lastAssignedAt: m.last_assigned_at ? toIso(m.last_assigned_at) : null, openCount: m.open_count }));
    const chosen = chooseMember(candidates, q.assignment_mode, q.required_skills ?? []);
    if (chosen) await tx.execute(sql`update ticket_queue_member set last_assigned_at = now() where queue_id = ${queueId} and member_id = ${chosen}`);
    return chosen;
  }
}
