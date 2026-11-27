import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { FilterSchema, type Filter } from '@kasuwa/shared';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DbService, row } from '../../core/db/db.service';
import { OutboxService } from '../../core/events/outbox.service';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { JobsService } from '../common/jobs.service';
import { iterateRecords, RECORDS_GATEWAY, type ObjectMeta, type RecordsGateway, type SortSpec } from '../common/records-gateway';
import { assertInsideDataDir, tenantDir } from '../common/storage';
import { valueToCell } from './field-values';
import { createGridWriter } from './spreadsheet';

export const ExportRequestSchema = z.object({
  object: z.string().min(1),
  format: z.enum(['CSV', 'XLSX']).default('CSV'),
  viewId: z.string().uuid().optional(),
  filter: FilterSchema.optional(),
  sort: z.array(z.object({ field: z.string(), dir: z.enum(['asc', 'desc']) })).max(3).optional(),
  columns: z.array(z.string()).max(100).optional(),
  ids: z.array(z.string().uuid()).max(10_000).optional(),
  /** Use option labels (true) or raw option values (false) for select fields. */
  labels: z.boolean().default(true),
});
export type ExportRequest = z.infer<typeof ExportRequestSchema>;

export type ExportJobRow = {
  id: string; objectId: string; format: 'CSV' | 'XLSX'; status: 'QUEUED' | 'RUNNING' | 'DONE' | 'FAILED';
  processed: number; total: number | null; error: string | null; createdAt: string; finishedAt: string | null;
};
const COLS = sql`id, object_id as "objectId", format, status, processed, total, error, created_at as "createdAt", finished_at as "finishedAt"`;

/** The requester, persisted with the job so the worker exports exactly what they may read. */
type Actor = { userId: string; memberId: string | null; roleIds: string[]; programmeIds: string[] | '*'; flags: string[]; tz: string; locale: string };
const toActor = (c: RequestContext): Actor => ({ userId: c.userId, memberId: c.memberId, roleIds: c.roleIds, programmeIds: c.programmeIds, flags: [...c.permissionFlags], tz: c.timeZone, locale: c.locale });
export const fromActor = (tenantId: string, a: Actor): RequestContext => ({
  tenantId, userId: a.userId, memberId: a.memberId, roleIds: a.roleIds, programmeIds: a.programmeIds, permissionFlags: new Set(a.flags),
  timeZone: a.tz, locale: a.locale, actor: { type: 'user', id: a.userId },
});

const SKIP_COLUMNS = new Set(['position', 'deletedAt']);

/** Default export columns: visible view columns, else every readable non-internal field. */
export function resolveColumns(obj: ObjectMeta, requested?: string[], viewColumns?: string[]): ObjectMeta['fields'] {
  const byName = new Map(obj.fields.map((f) => [f.apiName, f]));
  const names = requested?.length ? requested : viewColumns?.length ? viewColumns : obj.fields.filter((f) => !SKIP_COLUMNS.has(f.apiName) && f.type !== 'FILES').map((f) => f.apiName);
  return names.map((n) => byName.get(n)).filter((f): f is ObjectMeta['fields'][number] => !!f);
}

@Injectable()
export class ExportService {
  constructor(
    private readonly db: DbService,
    private readonly jobs: JobsService,
    @Inject(RECORDS_GATEWAY) private readonly gateway: RecordsGateway,
    private readonly outbox: OutboxService,
  ) {
    jobs.register('export', (d) => this.run(String(d.tenantId), String(d.jobId)));
  }

  private assertAllowed(ctx: RequestContext): void {
    if (!ctx.permissionFlags.has('EXPORT_CSV')) throw new ForbiddenException('You do not have permission to export data');
  }

  async create(ctx: RequestContext, req: ExportRequest): Promise<ExportJobRow> {
    this.assertAllowed(ctx);
    const obj = await this.gateway.getObject(ctx, req.object);
    const job = await this.db.withTenantTx(ctx, async (tx) => {
      if (req.viewId && !(await row(tx, sql`select 1 from "view" where id = ${req.viewId}`))) throw new NotFoundException('View not found');
      const created = (await row<ExportJobRow>(
        tx,
        sql`insert into export_job (tenant_id, member_id, object_id, format, spec)
          values (${ctx.tenantId}, ${ctx.memberId}, ${obj.id}, ${req.format}, ${JSON.stringify({ ...req, actor: toActor(ctx) })}::jsonb) returning ${COLS}`,
      ))!;
      await this.outbox.emit(tx, ctx, { type: 'export.created', object: req.object, payload: { kind: 'records', object: req.object, format: req.format, viewId: req.viewId ?? null, exportJobId: created.id } });
      return created;
    });
    await this.jobs.enqueue('export', { tenantId: ctx.tenantId, jobId: job.id });
    return job;
  }

  async get(ctx: RequestContext, id: string): Promise<ExportJobRow> {
    const j = await this.db.withTenantTx(ctx, (tx) => row<ExportJobRow>(tx, sql`select ${COLS} from export_job where id = ${id} and (member_id = ${ctx.memberId} or member_id is null)`));
    if (!j) throw new NotFoundException('Export not found');
    return j;
  }

  /** Worker entry point: streams records page by page into the output file, updating progress as it goes. */
  async run(tenantId: string, jobId: string): Promise<void> {
    const job = await this.db.withTenantTx(systemContext(tenantId), (tx) =>
      row<{ spec: ExportRequest & { actor: Actor }; objectId: string; format: 'CSV' | 'XLSX'; status: string }>(tx, sql`select spec, object_id as "objectId", format, status from export_job where id = ${jobId}`),
    );
    if (!job || job.status === 'DONE') return;
    const ctx = fromActor(tenantId, job.spec.actor);
    const setState = (frag: ReturnType<typeof sql>) => this.db.withTenantTx(ctx, (tx) => tx.execute(sql`update export_job set ${frag} where id = ${jobId}`));
    try {
      await setState(sql`status = 'RUNNING', processed = 0`);
      const obj = await this.gateway.getObject(ctx, job.objectId);
      let viewCols: string[] | undefined;
      let filter: Filter | undefined = job.spec.filter as Filter | undefined;
      let sort: SortSpec[] | undefined = job.spec.sort;
      if (job.spec.viewId) {
        const v = await this.db.withTenantTx(ctx, (tx) =>
          row<{ filter: Filter; sorts: SortSpec[]; cols: string[] | null }>(
            tx,
            sql`select v.filter, v.sorts, (select array_agg(f.api_name order by vf.position) from view_field vf join field_metadata f on f.id = vf.field_id where vf.view_id = v.id and vf.is_visible) as cols from "view" v where v.id = ${job.spec.viewId}`,
          ),
        );
        if (v) {
          viewCols = v.cols ?? undefined;
          filter = filter ?? (Object.keys(v.filter ?? {}).length ? v.filter : undefined);
          sort = sort ?? (v.sorts?.length ? v.sorts : undefined);
        }
      }
      if (job.spec.ids?.length) filter = { id: { in: job.spec.ids } } as Filter;
      const cols = resolveColumns(obj, job.spec.columns, viewCols);
      const dir = await tenantDir(tenantId, 'exports');
      const path = join(dir, `${jobId}.${job.format.toLowerCase()}`);
      const w = createGridWriter(job.format, path, obj.labelPlural);
      await w.writeRow(cols.map((c) => c.label));
      let done = 0;
      let total: number | null = null;
      for await (const page of iterateRecords(this.gateway, ctx, obj.apiName, { filter, sort })) {
        for (const r of page) await w.writeRow(cols.map((c) => valueToCell(c, r[c.apiName], { options: job.spec.labels })));
        done += page.length;
        if (total === null) total = (await this.gateway.query(ctx, obj.apiName, { filter, limit: 1 })).totalCount ?? null;
        await setState(sql`processed = ${done}, total = ${total}`);
      }
      await w.finish();
      await setState(sql`status = 'DONE', processed = ${done}, total = ${done}, file_path = ${path}, finished_at = now()`);
    } catch (e) {
      await setState(sql`status = 'FAILED', error = ${(e as Error).message.slice(0, 500)}, finished_at = now()`);
      throw e;
    }
  }

  /** Resolves the stored file after the signed-link check. Runs without a user, scoped to the tenant in the token. */
  async fileFor(tenantId: string, id: string): Promise<{ path: string; filename: string; contentType: string; size: number }> {
    const j = await this.db.withTenantTx(systemContext(tenantId), (tx) => row<{ file_path: string | null; format: 'CSV' | 'XLSX'; objectApi: string }>(tx, sql`select e.file_path, e.format, o.api_name as "objectApi" from export_job e join object_metadata o on o.id = e.object_id where e.id = ${id} and e.status = 'DONE'`));
    if (!j?.file_path) throw new NotFoundException('Export not ready');
    const path = assertInsideDataDir(j.file_path);
    const ext = j.format.toLowerCase();
    return {
      path, filename: `${j.objectApi}-export.${ext}`, size: (await stat(path)).size,
      contentType: j.format === 'CSV' ? 'text/csv; charset=utf-8' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    };
  }

  /** Single-record export as a one-row sheet (or JSON). */
  async exportRecord(ctx: RequestContext, object: string, id: string): Promise<{ header: string[]; row: unknown[]; json: Record<string, unknown> }> {
    this.assertAllowed(ctx);
    const obj = await this.gateway.getObject(ctx, object);
    const page = await this.gateway.query(ctx, obj.apiName, { filter: { id: { eq: id } } as Filter, limit: 1 });
    const rec = page.rows[0];
    if (!rec) throw new NotFoundException('Record not found');
    const cols = resolveColumns(obj);
    return { header: cols.map((c) => c.label), row: cols.map((c) => valueToCell(c, rec[c.apiName])), json: rec };
  }
}
