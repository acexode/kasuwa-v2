import { Injectable, Optional } from '@nestjs/common';
import { evaluateFilter, type Filter } from '@kasuwa/shared';
import { sql } from 'drizzle-orm';
import { DbService, row, rows, toDate, toIso, type Tx } from '../../core/db/db.service';
import { OutboxService } from '../../core/events/outbox.service';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { RecordsService } from '../../core/records/records.service';
import { addBusinessMinutes, businessMinutesBetween, type BusinessCalendar } from '../business-hours/business-time';
import { BusinessHoursService } from '../business-hours/business-hours.service';
import { NotificationService } from '../notifications/notifications.service';
import { DEFAULT_WARN_PCT, milestoneMinutes, raisePriority, warnMinutes, type Milestone, type SlaKind } from './rules';
import type { TicketPriority } from './standard-objects';

export type TicketRow = {
  id: string; tenant_id: string; programme_id: string | null; number: number; subject: string; status: string; priority: TicketPriority; account_id: string | null;
  assignee_id: string | null; queue_id: string | null; first_response_at: string | null; sla_policy_id: string | null; sla_breached: boolean;
};
type SlaRow = {
  id: string; ticket_id: string; policy_id: string | null; kind: SlaKind; status: 'running' | 'paused' | 'met' | 'breached' | 'cancelled'; target_minutes: number;
  started_at: string; due_at: string; warn_at: string | null; paused_at: string | null; warned_at: string | null; breached_at: string | null; met_at: string | null; calendar_id: string | null;
};
type PolicyRow = { id: string; name: string; criteria: Filter; milestones: Milestone[]; business_calendar_id: string | null; pause_statuses: string[] };

export const slaView = (s: SlaRow) => ({
  id: s.id, ticketId: s.ticket_id, policyId: s.policy_id, kind: s.kind, status: s.status, targetMinutes: s.target_minutes,
  startedAt: toIso(s.started_at), dueAt: toIso(s.due_at), warnAt: s.warn_at ? toIso(s.warn_at) : null, pausedAt: s.paused_at ? toIso(s.paused_at) : null,
  warnedAt: s.warned_at ? toIso(s.warned_at) : null, breachedAt: s.breached_at ? toIso(s.breached_at) : null, metAt: s.met_at ? toIso(s.met_at) : null,
});

/**
 * SLA clocks. Each milestone is one `ticket_sla` row measured in business time on the policy's calendar. Pausing stores the
 * pause instant; resuming re-adds the remaining business minutes from "now", so time spent pending never counts.
 */
@Injectable()
export class SlaService {
  constructor(
    private readonly db: DbService,
    private readonly hours: BusinessHoursService,
    private readonly outbox: OutboxService,
    private readonly records: RecordsService,
    @Optional() private readonly notifications?: NotificationService,
  ) {}

  // ---- policy selection ---------------------------------------------------------------------------------------

  async policies(tx: Tx): Promise<PolicyRow[]> {
    return rows<PolicyRow>(tx, sql`select id, name, criteria, milestones, business_calendar_id, pause_statuses from sla_policy where is_active order by position, created_at`);
  }

  /** Entitlement on the account wins (when valid and not exhausted), otherwise the first policy whose criteria match. */
  async selectPolicy(tx: Tx, record: Record<string, unknown>, now: Date): Promise<PolicyRow | null> {
    const accountId = record.accountId as string | null | undefined;
    if (accountId) {
      const ent = await row<{ sla_policy_id: string | null }>(tx, sql`select sla_policy_id from entitlement
        where company_id = ${accountId} and is_active and sla_policy_id is not null
          and (starts_on is null or starts_on <= ${now.toISOString().slice(0, 10)}::date) and (ends_on is null or ends_on >= ${now.toISOString().slice(0, 10)}::date)
          and (kind = 'unlimited' or total is null or used < total)
        order by created_at limit 1`);
      if (ent?.sla_policy_id) {
        const p = await row<PolicyRow>(tx, sql`select id, name, criteria, milestones, business_calendar_id, pause_statuses from sla_policy where id = ${ent.sla_policy_id} and is_active`);
        if (p) return p;
      }
    }
    for (const p of await this.policies(tx)) if (evaluateFilter(p.criteria, record, now)) return p;
    return null;
  }

  // ---- lifecycle ----------------------------------------------------------------------------------------------

  private async calendarFor(tx: Tx, tenantId: string, calendarId: string | null): Promise<BusinessCalendar> {
    return this.hours.loadCalendar(tenantId, calendarId, tx);
  }

  private async createTimer(tx: Tx, t: TicketRow, p: PolicyRow, m: Milestone, now: Date): Promise<void> {
    const target = milestoneMinutes(m, t.priority);
    const cal = await this.calendarFor(tx, t.tenant_id, p.business_calendar_id);
    const due = addBusinessMinutes(cal, now, target);
    const warn = addBusinessMinutes(cal, now, warnMinutes(target, m.warnPct ?? DEFAULT_WARN_PCT));
    await tx.execute(sql`insert into ticket_sla (tenant_id, programme_id, ticket_id, policy_id, kind, status, target_minutes, started_at, due_at, warn_at, calendar_id)
      values (${t.tenant_id}, ${t.programme_id}, ${t.id}, ${p.id}, ${m.kind}, 'running', ${target}, ${now.toISOString()}, ${due.toISOString()}, ${warn.toISOString()}, ${p.business_calendar_id})`);
  }

  /** Called once at intake. Creates first-response and resolution timers from the matching policy. */
  async start(tx: Tx, t: TicketRow, record: Record<string, unknown>, now = new Date()): Promise<string | null> {
    const policy = await this.selectPolicy(tx, record, now);
    if (!policy) return null;
    for (const kind of ['first_response', 'resolution'] as const) {
      const m = policy.milestones.find((x) => x.kind === kind);
      if (m) await this.createTimer(tx, t, policy, m, now);
    }
    await tx.execute(sql`update ticket set sla_policy_id = ${policy.id} where id = ${t.id}`);
    await this.syncDueDates(tx, t.id);
    return policy.id;
  }

  async syncDueDates(tx: Tx, ticketId: string): Promise<void> {
    await tx.execute(sql`update ticket set
        first_response_due_at = (select due_at from ticket_sla where ticket_id = ${ticketId} and kind = 'first_response' order by started_at desc limit 1),
        resolution_due_at = (select due_at from ticket_sla where ticket_id = ${ticketId} and kind = 'resolution' order by started_at desc limit 1)
      where id = ${ticketId}`);
  }

  private async markMet(tx: Tx, ticketId: string, kinds: SlaKind[], now: Date): Promise<number> {
    const r = await tx.execute(sql`update ticket_sla set status = 'met', met_at = ${now.toISOString()}
      where ticket_id = ${ticketId} and status in ('running', 'paused') and kind in (select jsonb_array_elements_text(${JSON.stringify(kinds)}::jsonb))`);
    return r.rowCount ?? 0;
  }

  /** A public reply from an agent satisfies the first-response and next-response milestones. */
  async onAgentReply(tx: Tx, t: TicketRow, now = new Date()): Promise<void> {
    await this.markMet(tx, t.id, ['first_response', 'next_response'], now);
    if (!t.first_response_at) await tx.execute(sql`update ticket set first_response_at = ${now.toISOString()} where id = ${t.id} and first_response_at is null`);
  }

  /** After the first agent reply, each customer message starts a next-response timer (one at a time). */
  async onCustomerMessage(tx: Tx, t: TicketRow, now = new Date()): Promise<void> {
    if (!t.first_response_at || !t.sla_policy_id) return;
    const running = await row(tx, sql`select 1 from ticket_sla where ticket_id = ${t.id} and kind = 'next_response' and status in ('running', 'paused')`);
    if (running) return;
    const p = await row<PolicyRow>(tx, sql`select id, name, criteria, milestones, business_calendar_id, pause_statuses from sla_policy where id = ${t.sla_policy_id}`);
    const m = p?.milestones.find((x) => x.kind === 'next_response');
    if (p && m) await this.createTimer(tx, t, p, m, now);
  }

  async pause(tx: Tx, ticketId: string, now = new Date()): Promise<void> {
    await tx.execute(sql`update ticket_sla set status = 'paused', paused_at = ${now.toISOString()} where ticket_id = ${ticketId} and status = 'running'`);
  }

  async resume(tx: Tx, t: Pick<TicketRow, 'id' | 'tenant_id'>, now = new Date()): Promise<void> {
    const paused = await rows<SlaRow>(tx, sql`select * from ticket_sla where ticket_id = ${t.id} and status = 'paused'`);
    for (const s of paused) {
      const cal = await this.calendarFor(tx, t.tenant_id, s.calendar_id);
      const pausedAt = toDate(s.paused_at ?? now);
      const remaining = businessMinutesBetween(cal, pausedAt, toDate(s.due_at));
      const due = addBusinessMinutes(cal, now, remaining);
      const warnRemaining = s.warn_at && !s.warned_at ? businessMinutesBetween(cal, pausedAt, toDate(s.warn_at)) : null;
      const warn = warnRemaining === null ? null : addBusinessMinutes(cal, now, warnRemaining);
      await tx.execute(sql`update ticket_sla set status = 'running', paused_at = null, due_at = ${due.toISOString()},
        warn_at = ${warn ? warn.toISOString() : s.warn_at ? toDate(s.warn_at).toISOString() : null} where id = ${s.id}`);
    }
    await this.syncDueDates(tx, t.id);
  }

  /** Ticket solved: resolution is met (an already-breached timer stays breached). */
  async onSolved(tx: Tx, ticketId: string, now = new Date()): Promise<void> {
    await this.markMet(tx, ticketId, ['resolution', 'first_response', 'next_response'], now);
    await this.syncDueDates(tx, ticketId);
  }

  /** Solved ticket reopened: restart the resolution clock from the full target. */
  async onReopened(tx: Tx, t: TicketRow, now = new Date()): Promise<void> {
    const last = await row<SlaRow>(tx, sql`select * from ticket_sla where ticket_id = ${t.id} and kind = 'resolution' order by started_at desc limit 1`);
    if (!last || last.status !== 'met') return;
    const p = last.policy_id ? await row<PolicyRow>(tx, sql`select id, name, criteria, milestones, business_calendar_id, pause_statuses from sla_policy where id = ${last.policy_id}`) : undefined;
    if (!p) return;
    const m = p.milestones.find((x) => x.kind === 'resolution');
    if (m) await this.createTimer(tx, t, p, m, now);
    await this.syncDueDates(tx, t.id);
  }

  async cancel(tx: Tx, ticketId: string): Promise<void> {
    await tx.execute(sql`update ticket_sla set status = 'cancelled' where ticket_id = ${ticketId} and status in ('running', 'paused')`);
  }

  async forTicket(tx: Tx, ticketId: string) {
    return (await rows<SlaRow>(tx, sql`select * from ticket_sla where ticket_id = ${ticketId} order by started_at, kind`)).map(slaView);
  }

  // ---- sweep: warnings, breaches, escalations -----------------------------------------------------------------

  /** Runs for one tenant. Returns how many warnings and breaches fired. Safe to run concurrently (rows are locked and re-checked). */
  async sweep(tenantId: string, now = new Date()): Promise<{ warned: number; breached: number }> {
    const ctx = systemContext(tenantId);
    let warned = 0, breached = 0;
    const due = await this.db.withTenantTx(ctx, (tx) => rows<{ id: string }>(tx, sql`select id from ticket_sla
      where status = 'running' and ((warn_at <= ${now.toISOString()} and warned_at is null) or due_at <= ${now.toISOString()}) order by due_at limit 200`));
    for (const { id } of due) {
      await this.db.withTenantTx(ctx, async (tx) => {
        const s = await row<SlaRow>(tx, sql`select * from ticket_sla where id = ${id} and status = 'running' for update skip locked`);
        if (!s) return;
        const t = await row<TicketRow>(tx, sql`select * from ticket where id = ${s.ticket_id}`);
        if (!t) return;
        const isBreach = toDate(s.due_at) <= now;
        if (isBreach) {
          await tx.execute(sql`update ticket_sla set status = 'breached', breached_at = ${now.toISOString()} where id = ${id}`);
          await tx.execute(sql`update ticket set sla_breached = true where id = ${t.id}`);
          breached++;
        } else {
          await tx.execute(sql`update ticket_sla set warned_at = ${now.toISOString()} where id = ${id}`);
          warned++;
        }
        const type = isBreach ? 'sla.breached' : 'sla.warning';
        await this.outbox.emitFor(tx, tenantId, ctx.actor, {
          type, object: 'ticket', recordId: t.id,
          payload: { ticketId: t.id, number: t.number, subject: t.subject, kind: s.kind, dueAt: toIso(s.due_at), priority: t.priority, assigneeId: t.assignee_id, queueId: t.queue_id, programmeId: t.programme_id },
        });
        await this.escalate(tx, ctx, t, isBreach ? 'breach' : 'warning', s.kind);
      });
    }
    return { warned, breached };
  }

  /** Applies matching escalation rules. Notifications are sent after the transaction through the notification service. */
  private async escalate(tx: Tx, ctx: RequestContext, t: TicketRow, event: 'warning' | 'breach', kind: SlaKind): Promise<void> {
    const rules = await rows<{ id: string; name: string; criteria: Filter; actions: EscalationAction[] }>(tx, sql`select id, name, criteria, actions from escalation_rule
      where is_active and on_event = ${event} and (milestone is null or milestone = ${kind}) order by created_at`);
    if (!rules.length) return;
    const rec = await this.records.get(tx, ctx, 'ticket', t.id);
    for (const r of rules) {
      if (!evaluateFilter(r.criteria, rec)) continue;
      for (const a of r.actions) {
        if (a.type === 'reassign') {
          if (a.queueId) await tx.execute(sql`update ticket set queue_id = ${a.queueId}, assignee_id = ${a.memberId ?? null} where id = ${t.id}`);
          else if (a.memberId) await tx.execute(sql`update ticket set assignee_id = ${a.memberId} where id = ${t.id}`);
        } else if (a.type === 'raise_priority') {
          const cur = (await row<{ priority: TicketPriority }>(tx, sql`select priority from ticket where id = ${t.id}`))!.priority;
          await tx.execute(sql`update ticket set priority = ${raisePriority(cur)} where id = ${t.id}`);
        } else if (a.type === 'notify') {
          const ids = [...(a.memberIds ?? []), ...(a.assignee && t.assignee_id ? [t.assignee_id] : [])];
          if (ids.length) {
            await tx.execute(sql`insert into ticket_message (tenant_id, programme_id, ticket_id, kind, direction, body_text, author_name)
              values (${t.tenant_id}, ${t.programme_id}, ${t.id}, 'system', 'internal', ${`Escalation "${r.name}" fired on SLA ${event} (${kind}); notified ${ids.length} member(s).`}, 'System')`);
            this.pendingNotifications.push({ tenantId: t.tenant_id, ids, ticket: t, event, kind });
          }
        }
        await tx.execute(sql`insert into ticket_message (tenant_id, programme_id, ticket_id, kind, direction, body_text, author_name)
          values (${t.tenant_id}, ${t.programme_id}, ${t.id}, 'system', 'internal', ${`Escalation "${r.name}": ${a.type.replace('_', ' ')}`}, 'System')`);
      }
    }
  }

  private pendingNotifications: { tenantId: string; ids: string[]; ticket: TicketRow; event: string; kind: string }[] = [];

  /** Drains queued notifications (called after each sweep, outside the transaction). */
  async flushNotifications(): Promise<void> {
    const list = this.pendingNotifications.splice(0);
    for (const n of list) {
      await this.notifications?.notify(n.tenantId, {
        memberIds: n.ids, type: `sla.${n.event === 'breach' ? 'breached' : 'warning'}`,
        title: `SLA ${n.event === 'breach' ? 'breached' : 'warning'} on ticket #${n.ticket.number}`,
        body: `${n.ticket.subject} (${n.kind.replace('_', ' ')})`, link: `/objects/ticket/${n.ticket.id}`, data: { ticketId: n.ticket.id },
      }).catch(() => undefined);
    }
  }
}

export type EscalationAction =
  | { type: 'reassign'; queueId?: string; memberId?: string }
  | { type: 'notify'; memberIds?: string[]; assignee?: boolean }
  | { type: 'raise_priority' };
