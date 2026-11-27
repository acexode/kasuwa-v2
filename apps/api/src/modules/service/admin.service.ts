import { Injectable } from '@nestjs/common';
import type { Filter } from '@kasuwa/shared';
import { sql } from 'drizzle-orm';
import { DbService, row, rows, toIso } from '../../core/db/db.service';
import { badRequest, conflict, notFound } from '../../core/http/problem';
import type { RequestContext } from '../../core/request-context/request-context';
import type { Milestone } from './rules';
import type { EscalationAction } from './sla.service';

type PolicyRow = { id: string; programme_id: string | null; name: string; description: string | null; criteria: Filter; milestones: Milestone[]; business_calendar_id: string | null; pause_statuses: string[]; position: number; is_active: boolean };
const policyView = (p: PolicyRow) => ({ id: p.id, programmeId: p.programme_id, name: p.name, description: p.description, criteria: p.criteria, milestones: p.milestones, businessCalendarId: p.business_calendar_id, pauseStatuses: p.pause_statuses, position: p.position, isActive: p.is_active });

type EscRow = { id: string; name: string; on_event: 'warning' | 'breach'; milestone: string | null; criteria: Filter; actions: EscalationAction[]; is_active: boolean };
const escView = (e: EscRow) => ({ id: e.id, name: e.name, onEvent: e.on_event, milestone: e.milestone, criteria: e.criteria, actions: e.actions, isActive: e.is_active });

type EntRow = { id: string; company_id: string; plan_name: string; kind: 'cases' | 'hours' | 'unlimited'; total: string | null; used: string; starts_on: string | null; ends_on: string | null; sla_policy_id: string | null; is_active: boolean };
const entView = (e: EntRow) => ({
  id: e.id, companyId: e.company_id, planName: e.plan_name, kind: e.kind, total: e.total === null ? null : Number(e.total), used: Number(e.used),
  remaining: e.total === null || e.kind === 'unlimited' ? null : Math.max(0, Number(e.total) - Number(e.used)),
  startsOn: e.starts_on, endsOn: e.ends_on, slaPolicyId: e.sla_policy_id, isActive: e.is_active,
});

type MacroRow = { id: string; programme_id: string | null; name: string; description: string | null; changes: Record<string, unknown>; reply_template: string | null; reply_kind: 'public' | 'internal'; is_active: boolean; updated_at: string };
export const macroView = (m: MacroRow) => ({ id: m.id, programmeId: m.programme_id, name: m.name, description: m.description, changes: m.changes, replyTemplate: m.reply_template, replyKind: m.reply_kind, isActive: m.is_active, updatedAt: toIso(m.updated_at) });

export const MACRO_FIELDS = ['status', 'priority', 'ticketType', 'assigneeId', 'queueId'] as const;

/** Configuration CRUD for SLA policies, escalation rules, entitlements, macros and service settings. */
@Injectable()
export class ServiceAdminService {
  constructor(private readonly db: DbService) {}

  // ---- SLA policies -------------------------------------------------------------------------------------------

  async listPolicies(ctx: RequestContext) { return this.db.withTenantTx(ctx, async (tx) => (await rows<PolicyRow>(tx, sql`select * from sla_policy order by position, created_at`)).map(policyView)); }

  async createPolicy(ctx: RequestContext, i: { name: string; description?: string; criteria?: Filter; milestones: Milestone[]; businessCalendarId?: string | null; pauseStatuses?: string[]; position?: number; isActive?: boolean; programmeId?: string | null }) {
    return this.db.withTenantTx(ctx, async (tx) => {
      if (i.businessCalendarId && !(await row(tx, sql`select 1 from business_calendar where id = ${i.businessCalendarId}`))) throw badRequest('Unknown calendar', [{ field: 'businessCalendarId', message: 'Not found' }]);
      const p = await row<PolicyRow>(tx, sql`insert into sla_policy (tenant_id, programme_id, name, description, criteria, milestones, business_calendar_id, pause_statuses, position, is_active)
        values (${ctx.tenantId}, ${i.programmeId ?? null}, ${i.name}, ${i.description ?? null}, ${JSON.stringify(i.criteria ?? {})}::jsonb, ${JSON.stringify(i.milestones)}::jsonb, ${i.businessCalendarId ?? null},
          ${JSON.stringify(i.pauseStatuses ?? ['pending', 'on_hold'])}::jsonb, ${i.position ?? 0}, ${i.isActive ?? true}) returning *`);
      return policyView(p!);
    });
  }

  async updatePolicy(ctx: RequestContext, id: string, i: Partial<Parameters<ServiceAdminService['createPolicy']>[1]>) {
    return this.db.withTenantTx(ctx, async (tx) => {
      const c = await row<PolicyRow>(tx, sql`select * from sla_policy where id = ${id}`);
      if (!c) throw notFound('SLA policy not found');
      const p = await row<PolicyRow>(tx, sql`update sla_policy set name = ${i.name ?? c.name}, description = ${i.description === undefined ? c.description : i.description},
        criteria = ${JSON.stringify(i.criteria ?? c.criteria)}::jsonb, milestones = ${JSON.stringify(i.milestones ?? c.milestones)}::jsonb,
        business_calendar_id = ${i.businessCalendarId === undefined ? c.business_calendar_id : i.businessCalendarId}, pause_statuses = ${JSON.stringify(i.pauseStatuses ?? c.pause_statuses)}::jsonb,
        position = ${i.position ?? c.position}, is_active = ${i.isActive ?? c.is_active}, updated_at = now() where id = ${id} returning *`);
      return policyView(p!);
    });
  }

  async deletePolicy(ctx: RequestContext, id: string): Promise<void> {
    await this.db.withTenantTx(ctx, async (tx) => {
      const r = await tx.execute(sql`delete from sla_policy where id = ${id}`);
      if (!r.rowCount) throw notFound('SLA policy not found');
    });
  }

  // ---- escalation rules ---------------------------------------------------------------------------------------

  async listEscalations(ctx: RequestContext) { return this.db.withTenantTx(ctx, async (tx) => (await rows<EscRow>(tx, sql`select * from escalation_rule order by created_at`)).map(escView)); }

  async createEscalation(ctx: RequestContext, i: { name: string; onEvent: 'warning' | 'breach'; milestone?: string | null; criteria?: Filter; actions: EscalationAction[]; isActive?: boolean }) {
    return this.db.withTenantTx(ctx, async (tx) => {
      const e = await row<EscRow>(tx, sql`insert into escalation_rule (tenant_id, name, on_event, milestone, criteria, actions, is_active)
        values (${ctx.tenantId}, ${i.name}, ${i.onEvent}, ${i.milestone ?? null}, ${JSON.stringify(i.criteria ?? {})}::jsonb, ${JSON.stringify(i.actions)}::jsonb, ${i.isActive ?? true}) returning *`);
      return escView(e!);
    });
  }

  async updateEscalation(ctx: RequestContext, id: string, i: Partial<Parameters<ServiceAdminService['createEscalation']>[1]>) {
    return this.db.withTenantTx(ctx, async (tx) => {
      const c = await row<EscRow>(tx, sql`select * from escalation_rule where id = ${id}`);
      if (!c) throw notFound('Escalation rule not found');
      const e = await row<EscRow>(tx, sql`update escalation_rule set name = ${i.name ?? c.name}, on_event = ${i.onEvent ?? c.on_event}, milestone = ${i.milestone === undefined ? c.milestone : i.milestone},
        criteria = ${JSON.stringify(i.criteria ?? c.criteria)}::jsonb, actions = ${JSON.stringify(i.actions ?? c.actions)}::jsonb, is_active = ${i.isActive ?? c.is_active} where id = ${id} returning *`);
      return escView(e!);
    });
  }

  async deleteEscalation(ctx: RequestContext, id: string): Promise<void> {
    await this.db.withTenantTx(ctx, async (tx) => {
      const r = await tx.execute(sql`delete from escalation_rule where id = ${id}`);
      if (!r.rowCount) throw notFound('Escalation rule not found');
    });
  }

  // ---- entitlements -------------------------------------------------------------------------------------------

  async listEntitlements(ctx: RequestContext, companyId?: string) {
    return this.db.withTenantTx(ctx, async (tx) => (await rows<EntRow>(tx, companyId
      ? sql`select * from entitlement where company_id = ${companyId} order by created_at` : sql`select * from entitlement order by created_at`)).map(entView));
  }

  async createEntitlement(ctx: RequestContext, i: { companyId: string; planName: string; kind: 'cases' | 'hours' | 'unlimited'; total?: number | null; startsOn?: string | null; endsOn?: string | null; slaPolicyId?: string | null; isActive?: boolean }) {
    if (i.kind !== 'unlimited' && (i.total === undefined || i.total === null)) throw badRequest('A cases or hours entitlement needs a total', [{ field: 'total', message: 'Required' }]);
    return this.db.withTenantTx(ctx, async (tx) => {
      if (!(await row(tx, sql`select 1 from company where id = ${i.companyId} and deleted_at is null`))) throw badRequest('Unknown account', [{ field: 'companyId', message: 'Not found' }]);
      const e = await row<EntRow>(tx, sql`insert into entitlement (tenant_id, company_id, plan_name, kind, total, starts_on, ends_on, sla_policy_id, is_active)
        values (${ctx.tenantId}, ${i.companyId}, ${i.planName}, ${i.kind}, ${i.total ?? null}, ${i.startsOn ?? null}::date, ${i.endsOn ?? null}::date, ${i.slaPolicyId ?? null}, ${i.isActive ?? true}) returning *`);
      return entView(e!);
    });
  }

  async updateEntitlement(ctx: RequestContext, id: string, i: { planName?: string; total?: number | null; startsOn?: string | null; endsOn?: string | null; slaPolicyId?: string | null; isActive?: boolean }) {
    return this.db.withTenantTx(ctx, async (tx) => {
      const c = await row<EntRow>(tx, sql`select * from entitlement where id = ${id}`);
      if (!c) throw notFound('Entitlement not found');
      const e = await row<EntRow>(tx, sql`update entitlement set plan_name = ${i.planName ?? c.plan_name}, total = ${i.total === undefined ? c.total : i.total},
        starts_on = ${i.startsOn === undefined ? c.starts_on : i.startsOn}::date, ends_on = ${i.endsOn === undefined ? c.ends_on : i.endsOn}::date,
        sla_policy_id = ${i.slaPolicyId === undefined ? c.sla_policy_id : i.slaPolicyId}, is_active = ${i.isActive ?? c.is_active} where id = ${id} returning *`);
      return entView(e!);
    });
  }

  async deleteEntitlement(ctx: RequestContext, id: string): Promise<void> {
    await this.db.withTenantTx(ctx, async (tx) => {
      const r = await tx.execute(sql`delete from entitlement where id = ${id}`);
      if (!r.rowCount) throw notFound('Entitlement not found');
    });
  }

  /** Books usage against the account's active plan. Rejects when the plan has run out. */
  async consume(ctx: RequestContext, id: string, amount: number) {
    return this.db.withTenantTx(ctx, async (tx) => {
      const c = await row<EntRow>(tx, sql`select * from entitlement where id = ${id} for update`);
      if (!c) throw notFound('Entitlement not found');
      if (c.kind === 'unlimited') return entView(c);
      if (c.total !== null && Number(c.used) + amount > Number(c.total)) throw conflict(`Only ${Math.max(0, Number(c.total) - Number(c.used))} ${c.kind} remaining on "${c.plan_name}"`);
      const e = await row<EntRow>(tx, sql`update entitlement set used = used + ${amount} where id = ${id} returning *`);
      return entView(e!);
    });
  }

  // ---- macros -------------------------------------------------------------------------------------------------

  async listMacros(ctx: RequestContext, onlyActive = false) {
    return this.db.withTenantTx(ctx, async (tx) => (await rows<MacroRow>(tx, onlyActive ? sql`select * from macro where is_active order by name` : sql`select * from macro order by name`)).map(macroView));
  }

  async createMacro(ctx: RequestContext, i: { name: string; description?: string; changes?: Record<string, unknown>; replyTemplate?: string | null; replyKind?: 'public' | 'internal'; isActive?: boolean; programmeId?: string | null }) {
    return this.db.withTenantTx(ctx, async (tx) => {
      const m = await row<MacroRow>(tx, sql`insert into macro (tenant_id, programme_id, name, description, changes, reply_template, reply_kind, is_active, created_by)
        values (${ctx.tenantId}, ${i.programmeId ?? null}, ${i.name}, ${i.description ?? null}, ${JSON.stringify(i.changes ?? {})}::jsonb, ${i.replyTemplate ?? null}, ${i.replyKind ?? 'public'}, ${i.isActive ?? true}, ${ctx.memberId}) returning *`);
      return macroView(m!);
    });
  }

  async updateMacro(ctx: RequestContext, id: string, i: Partial<Parameters<ServiceAdminService['createMacro']>[1]>) {
    return this.db.withTenantTx(ctx, async (tx) => {
      const c = await row<MacroRow>(tx, sql`select * from macro where id = ${id}`);
      if (!c) throw notFound('Macro not found');
      const m = await row<MacroRow>(tx, sql`update macro set name = ${i.name ?? c.name}, description = ${i.description === undefined ? c.description : i.description}, changes = ${JSON.stringify(i.changes ?? c.changes)}::jsonb,
        reply_template = ${i.replyTemplate === undefined ? c.reply_template : i.replyTemplate}, reply_kind = ${i.replyKind ?? c.reply_kind}, is_active = ${i.isActive ?? c.is_active}, updated_at = now() where id = ${id} returning *`);
      return macroView(m!);
    });
  }

  async deleteMacro(ctx: RequestContext, id: string): Promise<void> {
    await this.db.withTenantTx(ctx, async (tx) => {
      const r = await tx.execute(sql`delete from macro where id = ${id}`);
      if (!r.rowCount) throw notFound('Macro not found');
    });
  }

  // ---- settings -----------------------------------------------------------------------------------------------

  async getSettings(ctx: RequestContext) {
    const s = await this.db.withTenantTx(ctx, (tx) => row<{ email_account_id: string | null; inbound_channel_ids: string[]; default_queue_id: string | null }>(tx, sql`select * from service_settings`));
    return { emailAccountId: s?.email_account_id ?? null, inboundChannelIds: s?.inbound_channel_ids ?? [], defaultQueueId: s?.default_queue_id ?? null };
  }

  async updateSettings(ctx: RequestContext, i: { emailAccountId?: string | null; inboundChannelIds?: string[]; defaultQueueId?: string | null }) {
    const cur = await this.getSettings(ctx);
    const next = { ...cur, ...Object.fromEntries(Object.entries(i).filter(([, v]) => v !== undefined)) } as typeof cur;
    await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`insert into service_settings (tenant_id, email_account_id, inbound_channel_ids, default_queue_id)
      values (${ctx.tenantId}, ${next.emailAccountId}, ${JSON.stringify(next.inboundChannelIds)}::jsonb, ${next.defaultQueueId})
      on conflict (tenant_id) do update set email_account_id = excluded.email_account_id, inbound_channel_ids = excluded.inbound_channel_ids, default_queue_id = excluded.default_queue_id, updated_at = now()`));
    return next;
  }
}
