import { Inject, Injectable, Optional } from '@nestjs/common';
import { PermissionFlag } from '@kasuwa/shared';
import { sql } from 'drizzle-orm';
import { DbService, row, rows } from '../../core/db/db.service';
import { notFound } from '../../core/http/problem';
import type { RequestContext } from '../../core/request-context/request-context';
import { iterateRecords, RECORDS_GATEWAY, type RecordsGateway } from '../common/records-gateway';
import { numericValue } from '../dashboards/aggregate';
import { NotificationService } from '../notifications/notifications.service';

export type AnomalyThresholds = {
  /** Open pipeline drop versus about a week ago that raises an alert (fraction). */
  pipelineDropPct: number;
  /** Rows exported by one member in 24 hours. */
  exportRows: number;
  exportJobs: number;
  /** Local hours outside [startHour, endHour) count as off-hours. */
  workStartHour: number;
  workEndHour: number;
  tz: string;
};
export const DEFAULT_THRESHOLDS: AnomalyThresholds = { pipelineDropPct: 0.2, exportRows: 5000, exportJobs: 5, workStartHour: 6, workEndHour: 22, tz: 'Africa/Lagos' };

export type AnomalyKind = 'PIPELINE_DROP' | 'MASS_EXPORT' | 'OFF_HOURS_ACCESS';
export type Candidate = { kind: AnomalyKind; severity: 'INFO' | 'WARN' | 'CRITICAL'; subjectMemberId: string | null; dedupeKey: string; title: string; details: Record<string, unknown> };

/** Pure: has the open pipeline fallen by at least the threshold? */
export function detectPipelineDrop(previous: number, current: number, t: Pick<AnomalyThresholds, 'pipelineDropPct'>): { dropPct: number } | null {
  if (previous <= 0 || current >= previous) return null;
  const dropPct = (previous - current) / previous;
  return dropPct >= t.pipelineDropPct ? { dropPct: Math.round(dropPct * 1000) / 1000 } : null;
}

/** Pure: is an instant outside working hours in `tz`? */
export function isOffHours(at: Date, t: Pick<AnomalyThresholds, 'workStartHour' | 'workEndHour' | 'tz'>): boolean {
  const h = Number(new Intl.DateTimeFormat('en-GB', { timeZone: t.tz, hour: '2-digit', hourCycle: 'h23' }).format(at));
  return h < t.workStartHour || h >= t.workEndHour;
}

const CLOSED = new Set(['WON', 'LOST']);

@Injectable()
export class AnomalyService {
  constructor(
    private readonly db: DbService,
    @Inject(RECORDS_GATEWAY) private readonly gateway: RecordsGateway,
    @Optional() private readonly notifications?: NotificationService,
  ) {}

  private async openPipeline(ctx: RequestContext): Promise<{ amount: number; count: number }> {
    let amount = 0;
    let count = 0;
    for await (const page of iterateRecords(this.gateway, ctx, 'opportunity', {})) {
      for (const o of page) {
        if (CLOSED.has(String(o.stage))) continue;
        count++;
        amount += numericValue(o.amount) ?? 0;
      }
    }
    return { amount, count };
  }

  private async detectPipeline(ctx: RequestContext, t: AnomalyThresholds): Promise<Candidate[]> {
    const now = await this.openPipeline(ctx);
    // Compare with the snapshot nearest to seven days ago (at least a day old), then record today's.
    const prev = await this.db.withTenantTx(ctx, (tx) => row<{ amount: string; takenAt: string }>(tx, sql`select open_amount_minor::text as amount, taken_at::text as "takenAt" from pipeline_snapshot
      where taken_at <= now() - interval '1 day' and taken_at >= now() - interval '10 days' order by abs(extract(epoch from (taken_at - (now() - interval '7 days')))) limit 1`));
    await this.db.withTenantTx(ctx, async (tx) => {
      await tx.execute(sql`insert into pipeline_snapshot (tenant_id, open_amount_minor, open_count) values (${ctx.tenantId}, ${now.amount}, ${now.count})`);
      await tx.execute(sql`delete from pipeline_snapshot where taken_at < now() - interval '90 days'`);
    });
    if (!prev) return [];
    const hit = detectPipelineDrop(Number(prev.amount), now.amount, t);
    if (!hit) return [];
    return [{
      kind: 'PIPELINE_DROP', severity: hit.dropPct >= 0.4 ? 'CRITICAL' : 'WARN', subjectMemberId: null, dedupeKey: `pipeline:${new Date().toISOString().slice(0, 10)}`,
      title: `Open pipeline is down ${Math.round(hit.dropPct * 100)}% on last week`, details: { previousMinor: Number(prev.amount), currentMinor: now.amount, since: prev.takenAt, dropPct: hit.dropPct },
    }];
  }

  private async detectExports(ctx: RequestContext, t: AnomalyThresholds): Promise<Candidate[]> {
    const rs = await this.db.withTenantTx(ctx, (tx) => rows<{ memberId: string; total: number; jobs: number }>(tx, sql`select member_id as "memberId", sum(coalesce(total, processed))::int as total, count(*)::int as jobs
      from export_job where created_at > now() - interval '24 hours' and member_id is not null group by member_id
      having sum(coalesce(total, processed)) >= ${t.exportRows} or count(*) >= ${t.exportJobs}`));
    return rs.map((r) => ({
      kind: 'MASS_EXPORT', severity: r.total >= t.exportRows * 4 ? 'CRITICAL' : 'WARN', subjectMemberId: r.memberId, dedupeKey: `export:${r.memberId}:${new Date().toISOString().slice(0, 10)}`,
      title: `A member exported ${r.total} rows in ${r.jobs} export(s) in 24 hours`, details: { rows: r.total, jobs: r.jobs },
    }));
  }

  private async detectOffHours(ctx: RequestContext, t: AnomalyThresholds): Promise<Candidate[]> {
    const logins = await this.db.withTenantTx(ctx, (tx) => rows<{ userId: string; at: string; memberId: string | null }>(tx, sql`select a.actor->>'id' as "userId", a.created_at::text as at, tm.id as "memberId"
      from audit_event a left join tenant_member tm on tm.user_id::text = a.actor->>'id'
      where a.type = 'auth.login' and a.created_at > now() - interval '24 hours'`));
    const byUser = new Map<string, { memberId: string | null; times: string[] }>();
    for (const l of logins) {
      if (!isOffHours(new Date(l.at), t)) continue;
      const e = byUser.get(l.userId) ?? { memberId: l.memberId, times: [] };
      e.times.push(l.at);
      byUser.set(l.userId, e);
    }
    return [...byUser.entries()].map(([userId, e]) => ({
      kind: 'OFF_HOURS_ACCESS', severity: 'INFO', subjectMemberId: e.memberId, dedupeKey: `offhours:${userId}:${new Date().toISOString().slice(0, 10)}`,
      title: `Sign-in outside working hours (${e.times.length})`, details: { logins: e.times.length, window: `${t.workStartHour}:00-${t.workEndHour}:00 ${t.tz}`, latest: e.times.sort().at(-1) },
    }));
  }

  /** Recipients: members of any role holding REVENUE_ADMIN. */
  private async admins(ctx: RequestContext): Promise<string[]> {
    return (await this.db.withTenantTx(ctx, (tx) => rows<{ id: string }>(tx, sql`select distinct ra.target_id as id from role_assignment ra
      join role_permission_flag f on f.role_id = ra.role_id where ra.target_type = 'member' and f.flag = ${PermissionFlag.REVENUE_ADMIN}`))).map((r) => r.id);
  }

  /** Runs every detector, stores new alerts (one per dedupe key and day) and notifies revenue admins. */
  async scan(ctx: RequestContext, override: Partial<AnomalyThresholds> = {}): Promise<{ raised: Candidate[] }> {
    const t = { ...DEFAULT_THRESHOLDS, ...override };
    const found = [...(await this.detectPipeline(ctx, t)), ...(await this.detectExports(ctx, t)), ...(await this.detectOffHours(ctx, t))];
    const raised: Candidate[] = [];
    for (const c of found) {
      const inserted = await this.db.withTenantTx(ctx, async (tx) => {
        const dup = await row(tx, sql`select 1 from anomaly_alert where kind = ${c.kind} and details->>'dedupeKey' = ${c.dedupeKey}`);
        if (dup) return false;
        await tx.execute(sql`insert into anomaly_alert (tenant_id, kind, severity, subject_member_id, details)
          values (${ctx.tenantId}, ${c.kind}, ${c.severity}, ${c.subjectMemberId}, ${JSON.stringify({ ...c.details, title: c.title, dedupeKey: c.dedupeKey })}::jsonb)`);
        return true;
      });
      if (inserted) raised.push(c);
    }
    if (raised.length && this.notifications) {
      const to = await this.admins(ctx);
      for (const c of raised) {
        if (to.length) await this.notifications.notify(ctx.tenantId, { memberIds: to, type: `anomaly.${c.kind.toLowerCase()}`, title: c.title, body: c.severity, link: '/insights/anomalies', data: { kind: c.kind, severity: c.severity } });
      }
    }
    return { raised };
  }

  list(ctx: RequestContext, opts: { includeAcknowledged?: boolean } = {}) {
    return this.db.withTenantTx(ctx, (tx) => rows(tx, sql`select id, kind, severity, subject_member_id as "subjectMemberId", details, detected_at as "detectedAt", acknowledged_at as "acknowledgedAt"
      from anomaly_alert where (${!!opts.includeAcknowledged} or acknowledged_at is null) order by detected_at desc limit 200`));
  }

  async acknowledge(ctx: RequestContext, id: string): Promise<void> {
    const r = await this.db.withTenantTx(ctx, (tx) => row(tx, sql`update anomaly_alert set acknowledged_at = now(), acknowledged_by = ${ctx.memberId} where id = ${id} and acknowledged_at is null returning id`));
    if (!r) throw notFound('Alert not found or already acknowledged');
  }
}
