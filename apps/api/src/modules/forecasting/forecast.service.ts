import { Inject, Injectable } from '@nestjs/common';
import type { Filter } from '@kasuwa/shared';
import { PermissionFlag } from '@kasuwa/shared';
import { sql } from 'drizzle-orm';
import { DbService, row, rows } from '../../core/db/db.service';
import { badRequest, conflict, forbidden, notFound } from '../../core/http/problem';
import { parseCsv } from '../import-export/csv';
import type { RequestContext } from '../../core/request-context/request-context';
import { AuditService } from '../audit/audit.service';
import { iterateRecords, RECORDS_GATEWAY, type RecordsGateway } from '../common/records-gateway';
import { numericValue } from '../dashboards/aggregate';
import { FiscalService, type FiscalPeriod } from './fiscal.service';
import { defaultLockAt, isLocked, type LockInfo } from './lock.logic';
import {
  addAmounts, attainment, buildRoleRows, callAccuracy, categoryOf, parseQuotaRows, cumulative, DEFAULT_STAGE_MAP, descendantRoles,
  sumByOwner, teamTotals, zero, type Accuracy, type Amounts, type ForecastCategory, type RoleForecastRow, type RoleRow, type StageMap,
} from './forecast.logic';

export type ForecastSettings = {
  stageMap: StageMap; amountField: string; dateField: string; ownerField: string; periodKind: 'QUARTER' | 'PERIOD';
  /** Submission lock rule (0 = Sunday .. 6 = Saturday), and how many hours ahead reps are reminded. */
  lockWeekday: number; lockTime: string; lockWeeksBeforeEnd: number; lockTimeZone: string; reminderHours: number;
  /** Workspace switches: reps submit their own call, managers adjust, reps see quota attainment. */
  allowOwnSubmission: boolean; allowAdjustments: boolean; showQuotas: boolean;
};
export const DEFAULT_SETTINGS: ForecastSettings = {
  stageMap: DEFAULT_STAGE_MAP, amountField: 'amount', dateField: 'closeDate', ownerField: 'ownerId', periodKind: 'QUARTER',
  lockWeekday: 5, lockTime: '17:00', lockWeeksBeforeEnd: 4, lockTimeZone: 'Africa/Lagos', reminderHours: 48,
  allowOwnSubmission: true, allowAdjustments: true, showQuotas: true,
};

export type ForecastRow = RoleForecastRow;

const MAX_OPPS = 50_000;

@Injectable()
export class ForecastService {
  constructor(
    private readonly db: DbService,
    private readonly fiscal: FiscalService,
    private readonly audit: AuditService,
    @Inject(RECORDS_GATEWAY) private readonly gateway: RecordsGateway,
  ) {}

  // ---- settings ----
  async getSettings(ctx: RequestContext): Promise<ForecastSettings> {
    const r = await this.db.withTenantTx(ctx, (tx) => row<ForecastSettings>(
      tx, sql`select stage_map as "stageMap", amount_field as "amountField", date_field as "dateField", owner_field as "ownerField", period_kind as "periodKind",
        lock_weekday as "lockWeekday", lock_time as "lockTime", lock_weeks_before_end as "lockWeeksBeforeEnd", lock_time_zone as "lockTimeZone", reminder_hours as "reminderHours",
        allow_own_submission as "allowOwnSubmission", allow_adjustments as "allowAdjustments", show_quotas as "showQuotas" from forecast_setting`));
    if (!r) return DEFAULT_SETTINGS;
    return { ...r, stageMap: { ...DEFAULT_STAGE_MAP, ...r.stageMap } };
  }

  async setSettings(ctx: RequestContext, patch: Partial<ForecastSettings>): Promise<ForecastSettings> {
    const next = { ...(await this.getSettings(ctx)), ...patch, stageMap: { ...(await this.getSettings(ctx)).stageMap, ...(patch.stageMap ?? {}) } };
    await this.db.withTenantTx(ctx, async (tx) => {
      await tx.execute(sql`insert into forecast_setting (tenant_id, stage_map, amount_field, date_field, owner_field, period_kind, lock_weekday, lock_time, lock_weeks_before_end, lock_time_zone, reminder_hours, allow_own_submission, allow_adjustments, show_quotas)
        values (${ctx.tenantId}, ${JSON.stringify(next.stageMap)}::jsonb, ${next.amountField}, ${next.dateField}, ${next.ownerField}, ${next.periodKind},
          ${next.lockWeekday}, ${next.lockTime}, ${next.lockWeeksBeforeEnd}, ${next.lockTimeZone}, ${next.reminderHours}, ${next.allowOwnSubmission}, ${next.allowAdjustments}, ${next.showQuotas})
        on conflict (tenant_id) do update set stage_map = excluded.stage_map, amount_field = excluded.amount_field, date_field = excluded.date_field,
          owner_field = excluded.owner_field, period_kind = excluded.period_kind, lock_weekday = excluded.lock_weekday, lock_time = excluded.lock_time,
          lock_weeks_before_end = excluded.lock_weeks_before_end, lock_time_zone = excluded.lock_time_zone, reminder_hours = excluded.reminder_hours, allow_own_submission = excluded.allow_own_submission,
          allow_adjustments = excluded.allow_adjustments, show_quotas = excluded.show_quotas, updated_at = now()`);
    });
    return next;
  }

  private isManager(ctx: RequestContext): boolean {
    return ctx.permissionFlags.has(PermissionFlag.FORECAST_ADJUST) || ctx.permissionFlags.has(PermissionFlag.REVENUE_ADMIN);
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
    const opps = await this.opportunities(ctx, period, s);
    const own = sumByOwner(opps, s.stageMap, { amount: s.amountField, owner: s.ownerField });
    const view = await this.roleView(ctx, periodId, own);
    if (!s.showQuotas && !this.isManager(ctx)) {
      // Quota attainment is hidden from reps when the workspace turns it off.
      view.rows = view.rows.map((r) => ({ ...r, quota: null, quotaDerived: false, attainmentPct: null }));
    }
    const submissions = await this.db.withTenantTx(ctx, (tx) => rows<{ memberId: string; submittedAt: string }>(tx, sql`select member_id as "memberId", submitted_at::text as "submittedAt" from forecast_submission where period_id = ${periodId}`));
    const reminders = await this.db.withTenantTx(ctx, (tx) => rows<{ memberId: string; sentAt: string }>(tx, sql`select member_id as "memberId", max(sent_at)::text as "sentAt" from forecast_reminder where period_id = ${periodId} group by member_id`));
    const lock = await this.lockOf(ctx, period, s);
    return { period, settings: s, rows: view.rows, tree: view.roots, unassigned: view.unassigned, truncated: opps.length >= MAX_OPPS, submissions, reminders, lock, totals: teamTotals(view.rows) };
  }

  /** Roll-up, adjustments and quotas applied to per-owner amounts the caller has already summed (Home brings its own, currency-converted ones). */
  async roleView(ctx: RequestContext, periodId: string, own: Map<string | null, Amounts>) {
    const [org, quotas, adj] = await Promise.all([this.orgStructure(ctx), this.quotas(ctx, periodId), this.adjustments(ctx, periodId)]);
    return buildRoleRows(org, own, quotas, adj);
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

  // ---- submission lock ----
  /** When the period locks and whether it is locked now. A reopened period counts as open until the reopen window ends. */
  async lockOf(ctx: RequestContext, period: FiscalPeriod, settings?: ForecastSettings, now = new Date()): Promise<LockInfo> {
    const s = settings ?? (await this.getSettings(ctx));
    const r = await this.db.withTenantTx(ctx, (tx) => row<{ lockAt: string | null; reopenedUntil: string | null; reopenedBy: string | null; reason: string | null }>(
      tx, sql`select lock_at as "lockAt", reopened_until as "reopenedUntil", reopened_by as "reopenedBy", reopen_reason as reason from forecast_period_lock where period_id = ${period.id}`));
    const lockAt = r?.lockAt ? new Date(r.lockAt) : defaultLockAt(period.endsOn, { weekday: s.lockWeekday, time: s.lockTime, weeksBeforeEnd: s.lockWeeksBeforeEnd, timeZone: s.lockTimeZone });
    const until = r?.reopenedUntil ? new Date(r.reopenedUntil) : null;
    const reopened = !!until && until.getTime() > now.getTime();
    return {
      lockAt: lockAt.toISOString(), custom: !!r?.lockAt, locked: isLocked(now, lockAt, until),
      reopenedUntil: reopened ? until!.toISOString() : null, reopenedBy: reopened ? r?.reopenedBy ?? null : null, reopenReason: reopened ? r?.reason ?? null : null,
    };
  }

  /** Submissions and adjustments are refused once the period has locked, for everyone, until a manager reopens it. */
  private async assertOpen(ctx: RequestContext, period: FiscalPeriod): Promise<void> {
    const lock = await this.lockOf(ctx, period);
    if (lock.locked) throw conflict('The forecast for this period is locked. Ask a manager to reopen it.');
  }

  /** A manager reopens a locked period for a limited time. Always recorded in the audit log with who and why. */
  async reopen(ctx: RequestContext, periodId: string, input: { hours: number; reason?: string }): Promise<LockInfo> {
    if (!ctx.permissionFlags.has(PermissionFlag.FORECAST_ADJUST) && !ctx.permissionFlags.has(PermissionFlag.REVENUE_ADMIN)) throw forbidden('FORECAST_ADJUST permission required');
    const period = await this.fiscal.get(ctx, periodId);
    const before = await this.lockOf(ctx, period);
    if (!before.locked) throw conflict('This period is not locked');
    const until = new Date(Date.now() + input.hours * 3_600_000);
    await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`insert into forecast_period_lock (tenant_id, period_id, reopened_until, reopened_by, reopened_at, reopen_reason)
      values (${ctx.tenantId}, ${periodId}, ${until.toISOString()}::timestamptz, ${ctx.memberId}, now(), ${input.reason ?? null})
      on conflict (tenant_id, period_id) do update set reopened_until = excluded.reopened_until, reopened_by = excluded.reopened_by, reopened_at = now(), reopen_reason = excluded.reopen_reason, updated_at = now()`));
    await this.audit.log(ctx, 'admin.forecast_period_reopened', { object: 'fiscal_period', recordId: periodId, payload: { period: period.name, lockedAt: before.lockAt, reopenedUntil: until.toISOString(), reason: input.reason ?? null } });
    return this.lockOf(ctx, period);
  }

  /** Fixes the lock date for one period (admins), or clears it to go back to the default rule. */
  async setLockAt(ctx: RequestContext, periodId: string, lockAt: string | null): Promise<LockInfo> {
    if (!ctx.permissionFlags.has(PermissionFlag.REVENUE_ADMIN)) throw forbidden('REVENUE_ADMIN permission required');
    const period = await this.fiscal.get(ctx, periodId);
    await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`insert into forecast_period_lock (tenant_id, period_id, lock_at) values (${ctx.tenantId}, ${periodId}, ${lockAt}::timestamptz)
      on conflict (tenant_id, period_id) do update set lock_at = excluded.lock_at, updated_at = now()`));
    await this.audit.log(ctx, 'admin.forecast_lock_changed', { object: 'fiscal_period', recordId: periodId, payload: { period: period.name, lockAt } });
    return this.lockOf(ctx, period);
  }

  /** A member (or a manager, for someone below them) marks their forecast for the period as submitted. Re-submitting refreshes the time. */
  async submit(ctx: RequestContext, periodId: string, memberId?: string) {
    await this.assertOpen(ctx, await this.fiscal.get(ctx, periodId));
    const target = memberId ?? ctx.memberId;
    if (!target) throw badRequest('No member to submit for');
    if (target !== ctx.memberId && !this.isManager(ctx)) throw forbidden('You can only submit your own forecast');
    if (!this.isManager(ctx) && !(await this.getSettings(ctx)).allowOwnSubmission) throw conflict('Reps do not submit their own forecast in this workspace');
    const mine = (await this.byRole(ctx, periodId)).rows.find((r) => r.memberId === target);
    const callMinor = Math.round(mine?.forecast.COMMIT ?? 0);
    const closedMinor = Math.round(mine?.forecast.CLOSED ?? 0);
    await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`insert into forecast_submission_log (tenant_id, period_id, member_id, call_minor, closed_minor)
      values (${ctx.tenantId}, ${periodId}, ${target}, ${callMinor}, ${closedMinor})`));
    return this.db.withTenantTx(ctx, async (tx) => (await row<{ memberId: string; submittedAt: string }>(tx, sql`insert into forecast_submission (tenant_id, period_id, member_id, submitted_by)
      values (${ctx.tenantId}, ${periodId}, ${target}, ${ctx.memberId})
      on conflict (tenant_id, period_id, member_id) do update set submitted_at = now(), submitted_by = excluded.submitted_by
      returning member_id as "memberId", submitted_at::text as "submittedAt"`))!);
  }

  /** "Last week's call vs closed" for the period: how close the calls made a week ago were to what then closed. */
  async accuracy(ctx: RequestContext, periodId: string): Promise<Accuracy> {
    const log = await this.db.withTenantTx(ctx, (tx) => rows<{ memberId: string; callMinor: string; closedMinor: string; submittedAt: string }>(tx,
      sql`select member_id as "memberId", call_minor::text as "callMinor", closed_minor::text as "closedMinor", submitted_at::text as "submittedAt" from forecast_submission_log where period_id = ${periodId} and submitted_at > now() - interval '15 days'`));
    if (!log.length) return callAccuracy([], new Map(), new Date());
    const view = await this.byRole(ctx, periodId);
    const closedNow = new Map(view.rows.map((r) => [r.memberId, r.forecast.CLOSED]));
    return callAccuracy(log.map((l) => ({ memberId: l.memberId, callMinor: Number(l.callMinor), closedMinor: Number(l.closedMinor), submittedAt: new Date(l.submittedAt) })), closedNow, new Date());
  }

  /** Sets quotas from a CSV (email, amount). Whole file or nothing: any bad line or unknown email rejects it. */
  async importQuotas(ctx: RequestContext, periodId: string, csv: string, currency?: string) {
    if (!ctx.permissionFlags.has(PermissionFlag.REVENUE_ADMIN)) throw forbidden('REVENUE_ADMIN permission required');
    await this.fiscal.get(ctx, periodId);
    const parsed = parseQuotaRows(parseCsv(csv));
    if (parsed.errors.length) throw badRequest('The quota file has problems', parsed.errors.map((e) => ({ field: `line ${e.line}`, message: e.message })));
    if (!parsed.rows.length) throw badRequest('The quota file has no rows');
    return this.db.withTenantTx(ctx, async (tx) => {
      const members = await rows<{ id: string; email: string }>(tx, sql`select tm.id, lower(u.email) as email from tenant_member tm join "user" u on u.id = tm.user_id where tm.status = 'active'`);
      const byEmail = new Map(members.map((m) => [m.email, m.id]));
      const unknown = parsed.rows.filter((r) => !byEmail.has(r.email));
      if (unknown.length) throw badRequest('Some emails are not members of this workspace', unknown.map((r) => ({ field: r.email, message: 'Not a member' })));
      let created = 0;
      let updated = 0;
      for (const r of parsed.rows) {
        const id = byEmail.get(r.email)!;
        const hit = await row<{ id: string }>(tx, sql`select id from quota where period_id = ${periodId} and owner_type = 'USER' and owner_id = ${id} and deleted_at is null limit 1`);
        if (hit) {
          await tx.execute(sql`update quota set amount_minor = ${r.amountMinor}, updated_at = now() ${currency ? sql`, currency_code = ${currency}` : sql``} where id = ${hit.id}`);
          updated++;
        } else {
          await tx.execute(sql`insert into quota (tenant_id, name, owner_type, owner_id, period_id, amount_minor ${currency ? sql`, currency_code` : sql``}) values (${ctx.tenantId}, 'Quota', 'USER', ${id}, ${periodId}, ${r.amountMinor} ${currency ? sql`, ${currency}` : sql``})`);
          created++;
        }
      }
      return { created, updated };
    });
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
    if (!(await this.getSettings(ctx)).allowAdjustments) throw conflict('Manager adjustments are turned off for this workspace');
    await this.assertOpen(ctx, await this.fiscal.get(ctx, input.periodId));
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
