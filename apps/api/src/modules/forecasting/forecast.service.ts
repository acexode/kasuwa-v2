import { Inject, Injectable } from '@nestjs/common';
import type { Filter } from '@kasuwa/shared';
import { PermissionFlag } from '@kasuwa/shared';
import { sql } from 'drizzle-orm';
import { DbService, row, rows } from '../../core/db/db.service';
import { badRequest, forbidden, notFound } from '../../core/http/problem';
import type { RequestContext } from '../../core/request-context/request-context';
import { iterateRecords, RECORDS_GATEWAY, type RecordsGateway } from '../common/records-gateway';
import { numericValue } from '../dashboards/aggregate';
import { FiscalService, type FiscalPeriod } from './fiscal.service';
import {
  addAmounts, attainment, categoryOf, cumulative, DEFAULT_STAGE_MAP, descendantRoles, FORECAST_CATEGORIES, latestAdjustments, rollupByRole,
  sumByOwner, zero, type Amounts, type ForecastCategory, type RoleRow, type StageMap,
} from './forecast.logic';

export type ForecastSettings = { stageMap: StageMap; amountField: string; dateField: string; ownerField: string; periodKind: 'QUARTER' | 'PERIOD' };
export const DEFAULT_SETTINGS: ForecastSettings = { stageMap: DEFAULT_STAGE_MAP, amountField: 'amount', dateField: 'closeDate', ownerField: 'ownerId', periodKind: 'QUARTER' };

export type ForecastRow = {
  memberId: string; name: string; roleId: string | null;
  own: Amounts; rollup: Amounts; adjusted: Amounts; forecast: Amounts;
  quota: number | null; quotaDerived: boolean; attainmentPct: number | null;
  adjustedCategories: ForecastCategory[];
};

const MAX_OPPS = 50_000;

@Injectable()
export class ForecastService {
  constructor(
    private readonly db: DbService,
    private readonly fiscal: FiscalService,
    @Inject(RECORDS_GATEWAY) private readonly gateway: RecordsGateway,
  ) {}

  // ---- settings ----
  async getSettings(ctx: RequestContext): Promise<ForecastSettings> {
    const r = await this.db.withTenantTx(ctx, (tx) => row<{ stageMap: StageMap; amountField: string; dateField: string; ownerField: string; periodKind: 'QUARTER' | 'PERIOD' }>(
      tx, sql`select stage_map as "stageMap", amount_field as "amountField", date_field as "dateField", owner_field as "ownerField", period_kind as "periodKind" from forecast_setting`));
    if (!r) return DEFAULT_SETTINGS;
    return { ...r, stageMap: { ...DEFAULT_STAGE_MAP, ...r.stageMap } };
  }

  async setSettings(ctx: RequestContext, patch: Partial<ForecastSettings>): Promise<ForecastSettings> {
    const next = { ...(await this.getSettings(ctx)), ...patch, stageMap: { ...(await this.getSettings(ctx)).stageMap, ...(patch.stageMap ?? {}) } };
    await this.db.withTenantTx(ctx, async (tx) => {
      await tx.execute(sql`insert into forecast_setting (tenant_id, stage_map, amount_field, date_field, owner_field, period_kind)
        values (${ctx.tenantId}, ${JSON.stringify(next.stageMap)}::jsonb, ${next.amountField}, ${next.dateField}, ${next.ownerField}, ${next.periodKind})
        on conflict (tenant_id) do update set stage_map = excluded.stage_map, amount_field = excluded.amount_field, date_field = excluded.date_field,
          owner_field = excluded.owner_field, period_kind = excluded.period_kind, updated_at = now()`);
    });
    return next;
  }

  // ---- data ----
  /** Opportunities closing in the period, read through the records layer: the caller only forecasts what they may see. */
  private async opportunities(ctx: RequestContext, period: FiscalPeriod, s: ForecastSettings, extra?: Filter): Promise<Record<string, unknown>[]> {
    const parts: Filter[] = [{ [s.dateField]: { between: [period.startsOn, period.endsOn] } } as Filter];
    if (extra) parts.push(extra);
    const out: Record<string, unknown>[] = [];
    for await (const page of iterateRecords(this.gateway, ctx, 'opportunity', { filter: { and: parts } as Filter })) {
      out.push(...page);
      if (out.length >= MAX_OPPS) break;
    }
    return out;
  }

  private async orgStructure(ctx: RequestContext) {
    return this.db.withTenantTx(ctx, async (tx) => {
      const roles = await rows<RoleRow>(tx, sql`select id, label, parent_role_id as "parentId" from role`);
      const members = await rows<{ id: string; name: string; roleId: string | null }>(tx, sql`
        select tm.id, coalesce(nullif(u.name, ''), u.email) as name,
          (select ra.role_id from role_assignment ra where ra.target_type = 'member' and ra.target_id = tm.id order by ra.role_id limit 1) as "roleId"
        from tenant_member tm join "user" u on u.id = tm.user_id where tm.status = 'active'`);
      return { roles, members };
    });
  }

  private async quotas(ctx: RequestContext, periodId: string) {
    return this.db.withTenantTx(ctx, (tx) => rows<{ ownerType: string; ownerId: string | null; territoryId: string | null; amountMinor: string }>(
      tx, sql`select owner_type as "ownerType", owner_id as "ownerId", territory_id as "territoryId", amount_minor::text as "amountMinor" from quota where period_id = ${periodId} and deleted_at is null`));
  }

  private async adjustments(ctx: RequestContext, periodId: string) {
    return this.db.withTenantTx(ctx, (tx) => rows<{ subjectMemberId: string; category: ForecastCategory; amountMinor: number; createdAt: string }>(
      tx, sql`select subject_member_id as "subjectMemberId", category, amount_minor::float8 as "amountMinor", created_at::text as "createdAt" from forecast_adjustment where period_id = ${periodId}`));
  }

  /** Per-member forecast with role-hierarchy rollup, manager adjustments, quota and attainment. */
  async byRole(ctx: RequestContext, periodId: string) {
    const period = await this.fiscal.get(ctx, periodId);
    const s = await this.getSettings(ctx);
    const [opps, org, quotas, adj] = await Promise.all([this.opportunities(ctx, period, s), this.orgStructure(ctx), this.quotas(ctx, periodId), this.adjustments(ctx, periodId)]);
    const own = sumByOwner(opps, s.stageMap, { amount: s.amountField, owner: s.ownerField });
    const { roots, unassigned } = rollupByRole(org.roles, org.members, own);
    const roleTotal = new Map<string, Amounts>();
    const walk = (n: (typeof roots)[number]) => { roleTotal.set(n.roleId, n.total); n.children.forEach(walk); };
    roots.forEach(walk);
    const childTotals = (roleId: string) => org.roles.filter((r) => r.parentId === roleId).reduce((acc, r) => addAmounts(acc, roleTotal.get(r.id) ?? zero()), zero());
    const latest = latestAdjustments(adj);
    const userQuota = new Map(quotas.filter((q) => q.ownerType === 'USER' && q.ownerId).map((q) => [q.ownerId!, Number(q.amountMinor)]));
    const teamQuota = new Map(quotas.filter((q) => q.ownerType === 'TEAM' && q.ownerId).map((q) => [q.ownerId!, Number(q.amountMinor)]));
    const roleOf = new Map(org.members.map((m) => [m.id, m.roleId]));

    const result: ForecastRow[] = org.members.map((m) => {
      const mine = own.get(m.id) ?? zero();
      const rollup = m.roleId ? addAmounts(mine, childTotals(m.roleId)) : mine;
      const adjusted = zero();
      const adjustedCategories: ForecastCategory[] = [];
      for (const c of FORECAST_CATEGORIES) {
        const o = latest.get(`${m.id}|${c}`);
        adjusted[c] = o ?? rollup[c];
        if (o !== undefined) adjustedCategories.push(c);
      }
      const hasTeam = !!m.roleId && org.roles.some((r) => r.parentId === m.roleId);
      let quota = userQuota.get(m.id) ?? null;
      let derived = false;
      if (teamQuota.has(m.id)) quota = teamQuota.get(m.id)!;
      else if (hasTeam) {
        const sub = org.members.filter((x) => x.roleId && x.roleId !== m.roleId && descendantRoles(org.roles, m.roleId!).has(x.roleId)).map((x) => userQuota.get(x.id) ?? 0);
        quota = (quota ?? 0) + sub.reduce((a, b) => a + b, 0) || null;
        derived = quota !== null && !userQuota.has(m.id);
      }
      return {
        memberId: m.id, name: m.name, roleId: roleOf.get(m.id) ?? null, own: mine, rollup, adjusted,
        forecast: cumulative(adjusted), quota, quotaDerived: derived, attainmentPct: attainment(adjusted.CLOSED, quota), adjustedCategories,
      };
    }).filter((r) => r.quota !== null || Object.values(r.rollup).some((v) => v !== 0) || r.adjustedCategories.length > 0);

    const submissions = await this.db.withTenantTx(ctx, (tx) => rows<{ memberId: string; submittedAt: string }>(tx, sql`select member_id as "memberId", submitted_at::text as "submittedAt" from forecast_submission where period_id = ${periodId}`));
    return { period, settings: s, rows: result, tree: roots, unassigned, truncated: opps.length >= MAX_OPPS, submissions };
  }

  /** Territory view: opportunities assigned to each territory of the active model, rolled up the hierarchy. */
  async byTerritory(ctx: RequestContext, periodId: string) {
    const period = await this.fiscal.get(ctx, periodId);
    const s = await this.getSettings(ctx);
    const opps = await this.opportunities(ctx, period, s);
    const { territories, assignments, quotas } = await this.db.withTenantTx(ctx, async (tx) => {
      const model = await row<{ id: string }>(tx, sql`select id from territory_model where status = 'ACTIVE' and deleted_at is null`);
      if (!model) return { territories: [], assignments: [], quotas: [] };
      return {
        territories: await rows<{ id: string; name: string; parentId: string | null }>(tx, sql`select id, name, parent_id as "parentId" from territory where model_id = ${model.id} and deleted_at is null`),
        assignments: await rows<{ recordId: string; territoryId: string }>(tx, sql`select record_id as "recordId", territory_id as "territoryId" from territory_assignment where model_id = ${model.id} and object = 'opportunity'`),
        quotas: await rows<{ territoryId: string; amountMinor: string }>(tx, sql`select territory_id as "territoryId", amount_minor::text as "amountMinor" from quota where period_id = ${periodId} and owner_type = 'TERRITORY' and deleted_at is null`),
      };
    });
    const parentOf = new Map(territories.map((t) => [t.id, t.parentId]));
    const oppById = new Map(opps.map((o) => [o.id as string, o]));
    const own = new Map<string, Amounts>();
    for (const a of assignments) {
      const o = oppById.get(a.recordId);
      const cat = o ? categoryOf(o.stage, s.stageMap) : null;
      if (!o || !cat) continue;
      const cur = own.get(a.territoryId) ?? zero();
      cur[cat] += numericValue(o[s.amountField]) ?? 0;
      own.set(a.territoryId, cur);
    }
    const rolled = new Map<string, Amounts>();
    for (const [tid, amounts] of own) {
      for (let cur: string | null = tid, hops = 0; cur && hops < 64; hops++) {
        rolled.set(cur, addAmounts(rolled.get(cur) ?? zero(), amounts));
        cur = parentOf.get(cur) ?? null;
      }
    }
    const quotaOf = new Map(quotas.map((q) => [q.territoryId, Number(q.amountMinor)]));
    return {
      period, settings: s,
      rows: territories.map((t) => {
        const r = rolled.get(t.id) ?? zero();
        const q = quotaOf.get(t.id) ?? null;
        return { territoryId: t.id, name: t.name, parentId: t.parentId, own: own.get(t.id) ?? zero(), rollup: r, forecast: cumulative(r), quota: q, attainmentPct: attainment(r.CLOSED, q) };
      }),
    };
  }

  /** A member (or a manager, for someone below them) marks their forecast for the period as submitted. Re-submitting refreshes the time. */
  async submit(ctx: RequestContext, periodId: string, memberId?: string) {
    await this.fiscal.get(ctx, periodId);
    const target = memberId ?? ctx.memberId;
    if (!target) throw badRequest('No member to submit for');
    if (target !== ctx.memberId && !ctx.permissionFlags.has(PermissionFlag.FORECAST_ADJUST) && !ctx.permissionFlags.has(PermissionFlag.REVENUE_ADMIN)) throw forbidden('You can only submit your own forecast');
    return this.db.withTenantTx(ctx, async (tx) => (await row<{ memberId: string; submittedAt: string }>(tx, sql`insert into forecast_submission (tenant_id, period_id, member_id, submitted_by)
      values (${ctx.tenantId}, ${periodId}, ${target}, ${ctx.memberId})
      on conflict (tenant_id, period_id, member_id) do update set submitted_at = now(), submitted_by = excluded.submitted_by
      returning member_id as "memberId", submitted_at::text as "submittedAt"`))!);
  }

  /** Cumulative closed-won by week of the period (week 1 = first 7 days), up to the current week. */
  async trend(ctx: RequestContext, periodId: string) {
    const period = await this.fiscal.get(ctx, periodId);
    const s = await this.getSettings(ctx);
    const opps = await this.opportunities(ctx, period, s);
    const start = Date.parse(`${period.startsOn}T00:00:00Z`);
    const end = Date.parse(`${period.endsOn}T00:00:00Z`);
    const weeks = Math.max(1, Math.ceil(((end - start) / 86_400_000 + 1) / 7));
    const now = Date.now();
    const upTo = Math.min(weeks, Math.max(1, Math.floor((now - start) / (7 * 86_400_000)) + 1));
    const perWeek = new Array<number>(weeks).fill(0);
    for (const o of opps) {
      if (categoryOf(o.stage, s.stageMap) !== 'CLOSED') continue;
      const d = Date.parse(`${String(o[s.dateField]).slice(0, 10)}T00:00:00Z`);
      if (Number.isNaN(d)) continue;
      const w = Math.min(weeks - 1, Math.max(0, Math.floor((d - start) / (7 * 86_400_000))));
      perWeek[w]! += numericValue(o[s.amountField]) ?? 0;
    }
    let run = 0;
    const closed = perWeek.slice(0, upTo).map((v) => (run += v));
    return { weeks, currentWeek: upTo, closed, daysLeft: Math.max(0, Math.ceil((end - now) / 86_400_000)) };
  }

  /** Opportunities behind a number. `includeTeam` widens a member to everyone in roles below theirs. */
  async drilldown(ctx: RequestContext, q: { periodId: string; memberId: string; category?: ForecastCategory; includeTeam: boolean }) {
    const period = await this.fiscal.get(ctx, q.periodId);
    const s = await this.getSettings(ctx);
    const org = await this.orgStructure(ctx);
    const me = org.members.find((m) => m.id === q.memberId);
    if (!me) throw notFound('Member not found');
    let owners = [q.memberId];
    if (q.includeTeam && me.roleId) {
      const roles = descendantRoles(org.roles, me.roleId);
      owners = org.members.filter((m) => m.roleId && roles.has(m.roleId) && (m.id === q.memberId || m.roleId !== me.roleId)).map((m) => m.id);
    }
    const opps = await this.opportunities(ctx, period, s, { [s.ownerField]: { in: owners } } as Filter);
    const picked = opps.filter((o) => {
      const c = categoryOf(o.stage, s.stageMap);
      return c && (!q.category || cumulativeIncludes(q.category, c));
    });
    return picked.map((o) => ({ id: o.id, name: o.name, stage: o.stage, category: categoryOf(o.stage, s.stageMap), amount: o[s.amountField], closeDate: o[s.dateField], ownerId: o[s.ownerField] }));
  }

  // ---- adjustments ----
  /** A manager may adjust people below them in the role hierarchy; REVENUE_ADMIN may adjust anyone. */
  async adjust(ctx: RequestContext, input: { periodId: string; memberId: string; category: ForecastCategory; amountMinor: number; note?: string }) {
    if (!ctx.permissionFlags.has(PermissionFlag.FORECAST_ADJUST) && !ctx.permissionFlags.has(PermissionFlag.REVENUE_ADMIN)) throw forbidden('FORECAST_ADJUST permission required');
    if (!Number.isInteger(input.amountMinor) || input.amountMinor < 0) throw badRequest('Amount must be a non-negative whole number of minor units');
    const org = await this.orgStructure(ctx);
    const subject = org.members.find((m) => m.id === input.memberId);
    if (!subject) throw notFound('Member not found');
    if (!ctx.permissionFlags.has(PermissionFlag.REVENUE_ADMIN)) {
      const mine = org.members.find((m) => m.id === ctx.memberId);
      const reach = mine?.roleId ? descendantRoles(org.roles, mine.roleId) : new Set<string>();
      const allowed = mine && (subject.id === mine.id || (subject.roleId && reach.has(subject.roleId) && subject.roleId !== mine.roleId));
      if (!allowed) throw forbidden('You can only adjust the forecast of people below you in the role hierarchy');
    }
    const current = (await this.byRole(ctx, input.periodId)).rows.find((r) => r.memberId === input.memberId);
    const previous = current?.adjusted[input.category] ?? 0;
    return this.db.withTenantTx(ctx, async (tx) => (await row<{ id: string; createdAt: string }>(tx, sql`insert into forecast_adjustment
      (tenant_id, period_id, subject_member_id, category, previous_minor, amount_minor, note, adjusted_by)
      values (${ctx.tenantId}, ${input.periodId}, ${input.memberId}, ${input.category}, ${previous}, ${input.amountMinor}, ${input.note ?? null}, ${ctx.memberId})
      returning id, created_at::text as "createdAt"`))!);
  }

  history(ctx: RequestContext, periodId: string, memberId?: string) {
    return this.db.withTenantTx(ctx, (tx) => rows(tx, sql`select id, subject_member_id as "subjectMemberId", category, previous_minor::float8 as "previousMinor", amount_minor::float8 as "amountMinor",
      note, adjusted_by as "adjustedBy", created_at as "createdAt" from forecast_adjustment
      where period_id = ${periodId} and (${memberId ?? null}::uuid is null or subject_member_id = ${memberId ?? null}) order by created_at desc, id`));
  }
}

/** A cumulative category contains itself and every stricter one. */
function cumulativeIncludes(want: ForecastCategory, have: ForecastCategory): boolean {
  const order: ForecastCategory[] = ['CLOSED', 'COMMIT', 'BEST_CASE', 'PIPELINE'];
  return order.indexOf(have) <= order.indexOf(want);
}
