import { Inject, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DbService, row, rows } from '../../core/db/db.service';
import { badRequest } from '../../core/http/problem';
import { PermissionService } from '../../core/permissions/permission.service';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { memberContext } from '../common/member-context';
import { JobsService } from '../common/jobs.service';
import { MAILER, type Mailer } from '../common/mailer';
import { createGridWriter } from '../import-export/spreadsheet';
import { tenantDir } from '../common/storage';
import { DashboardService } from './dashboard.service';
import { JoinedReportService } from './joined-report.service';
import { ScheduleSchema } from './dashboard.schemas';
import { simplePdf } from './pdf';
import { ReportService, type RenderedReport } from './report.service';
import { randomUUID } from 'node:crypto';
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';

export type ScheduleRow = {
  id: string; targetType: 'REPORT' | 'DASHBOARD' | 'JOINED_REPORT'; targetId: string; cron: string; tz: string; recipients: string[];
  format: 'CSV' | 'XLSX' | 'PDF'; isActive: boolean; lastRunAt: string | null;
};
const COLS = sql`id, target_type as "targetType", target_id as "targetId", cron, tz, recipients, format, is_active as "isActive", last_run_at as "lastRunAt"`;
const DELIVER = 'deliver-schedule';

/** A cron expression has 5 (or 6, with seconds) space-separated fields; BullMQ rejects the rest when scheduling. */
export function looksLikeCron(expr: string): boolean {
  const n = expr.trim().split(/\s+/).length;
  return n === 5 || n === 6;
}

@Injectable()
export class ScheduleService {
  private readonly log = new Logger(ScheduleService.name);

  constructor(
    private readonly db: DbService,
    private readonly jobs: JobsService,
    private readonly reports: ReportService,
    private readonly dashboards: DashboardService,
    private readonly joined: JoinedReportService,
    @Inject(MAILER) private readonly mailer: Mailer,
    @Optional() private readonly permissions?: PermissionService,
  ) {
    jobs.register(DELIVER, (d) => this.deliver(String(d.tenantId), String(d.scheduleId)));
  }

  list(ctx: RequestContext): Promise<ScheduleRow[]> {
    return this.db.withTenantTx(ctx, (tx) => rows<ScheduleRow>(tx, sql`select ${COLS} from report_schedule order by created_at`));
  }

  async create(ctx: RequestContext, input: z.infer<typeof ScheduleSchema>): Promise<ScheduleRow> {
    if (!looksLikeCron(input.cron)) throw badRequest('Invalid cron expression', [{ field: 'cron', message: 'Expected 5 fields, e.g. "0 8 * * 1"' }]);
    try {
      new Intl.DateTimeFormat('en', { timeZone: input.tz });
    } catch {
      throw badRequest('Unknown time zone', [{ field: 'tz', message: 'Use an IANA name such as Africa/Lagos' }]);
    }
    const created = await this.db.withTenantTx(ctx, async (tx) => {
      const exists = await row(tx, input.targetType === 'REPORT' ? sql`select 1 from report where id = ${input.targetId}` : input.targetType === 'JOINED_REPORT' ? sql`select 1 from joined_report where id = ${input.targetId}` : sql`select 1 from dashboard where id = ${input.targetId}`);
      if (!exists) throw new NotFoundException(`${input.targetType.toLowerCase()} not found`);
      return (await row<ScheduleRow>(
        tx,
        sql`insert into report_schedule (tenant_id, target_type, target_id, cron, tz, recipients, format, is_active, created_by)
          values (${ctx.tenantId}, ${input.targetType}, ${input.targetId}, ${input.cron}, ${input.tz}, ${JSON.stringify(input.recipients)}::jsonb, ${input.format}, ${input.isActive}, ${ctx.memberId})
          returning ${COLS}`,
      ))!;
    });
    try {
      if (created.isActive) await this.jobs.upsertScheduler(`sched:${created.id}`, input.cron, input.tz, DELIVER, { tenantId: ctx.tenantId, scheduleId: created.id });
    } catch (e) {
      await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`delete from report_schedule where id = ${created.id}`));
      throw badRequest(`Could not schedule: ${(e as Error).message}`, [{ field: 'cron', message: 'Invalid cron expression' }]);
    }
    return created;
  }

  async setActive(ctx: RequestContext, id: string, isActive: boolean): Promise<ScheduleRow> {
    const s = await this.db.withTenantTx(ctx, (tx) => row<ScheduleRow>(tx, sql`update report_schedule set is_active = ${isActive} where id = ${id} returning ${COLS}`));
    if (!s) throw new NotFoundException('Schedule not found');
    if (isActive) await this.jobs.upsertScheduler(`sched:${id}`, s.cron, s.tz, DELIVER, { tenantId: ctx.tenantId, scheduleId: id });
    else await this.jobs.removeScheduler(`sched:${id}`);
    return s;
  }

  async remove(ctx: RequestContext, id: string): Promise<void> {
    await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`delete from report_schedule where id = ${id}`));
    await this.jobs.removeScheduler(`sched:${id}`);
  }

  private async renderDashboard(ctx: RequestContext, id: string, format: ScheduleRow['format']): Promise<RenderedReport> {
    const d = await this.dashboards.get(ctx, id);
    const grid: unknown[][] = [];
    for (const w of d.widgets ?? []) {
      if (!['KPI', 'BAR', 'LINE', 'PIE', 'FUNNEL'].includes(w.type)) continue;
      const data = await this.dashboards.widgetData(ctx, w.id);
      if ('points' in data) {
        grid.push([w.title ?? w.type, '']);
        for (const p of data.points) grid.push([p.label, p.value]);
        grid.push(['', '']);
      }
    }
    const safe = d.title.replace(/[^\w.-]+/g, '_').slice(0, 60) || 'dashboard';
    if (format === 'PDF') return { filename: `${safe}.pdf`, contentType: 'application/pdf', content: simplePdf(d.title, ['Widget / group', 'Value'], grid) };
    const path = join(await tenantDir(ctx.tenantId, 'reports'), `${randomUUID()}.${format.toLowerCase()}`);
    const w = createGridWriter(format, path, d.title);
    await w.writeRow(['Widget / group', 'Value']);
    for (const r of grid) await w.writeRow(r);
    await w.finish();
    try {
      const contentType = format === 'CSV' ? 'text/csv; charset=utf-8' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
      return { filename: `${safe}.${format.toLowerCase()}`, contentType, content: await readFile(path) };
    } finally {
      await rm(path, { force: true });
    }
  }

  /** Renders the target and mails it. Also callable directly ("send now"). Idempotent per run: a retry re-sends. */
  async deliver(tenantId: string, scheduleId: string): Promise<void> {
    const sys = systemContext(tenantId);
    const found = await this.db.withTenantTx(sys, (tx) => row<ScheduleRow & { createdBy: string | null }>(tx, sql`select ${COLS}, created_by as "createdBy" from report_schedule where id = ${scheduleId}`));
    if (!found || !found.isActive) return;
    const s: ScheduleRow = found;
    // Render with the owner's permissions and programme reach (not as system), so a schedule never shows more than its owner can see.
    let ctx: RequestContext = sys;
    if (this.permissions) {
      const owner = found.createdBy ? await memberContext(this.db, this.permissions, tenantId, found.createdBy) : null;
      if (!owner) {
        this.log.warn(`schedule ${scheduleId} skipped: its owner is no longer an active member`);
        return;
      }
      ctx = owner;
    }
    const file = s.targetType === 'REPORT' ? await this.reports.render(ctx, s.targetId, s.format) : s.targetType === 'JOINED_REPORT' ? await this.joined.render(ctx, s.targetId, s.format) : await this.renderDashboard(ctx, s.targetId, s.format);
    await this.mailer.send({
      to: s.recipients,
      subject: `Scheduled ${s.targetType.toLowerCase().replace('_', ' ')}: ${file.filename}`,
      text: 'Your scheduled Kasuwa export is attached.',
      attachments: [{ filename: file.filename, content: file.content, contentType: file.contentType }],
    });
    await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`update report_schedule set last_run_at = now() where id = ${scheduleId}`));
  }
}
