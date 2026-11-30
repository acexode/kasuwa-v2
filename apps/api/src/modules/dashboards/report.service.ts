import { randomUUID } from 'node:crypto';
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { getPath, type Filter } from '@kasuwa/shared';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DbService, row, rows } from '../../core/db/db.service';
import { badRequest } from '../../core/http/problem';
import type { RequestContext } from '../../core/request-context/request-context';
import { iterateRecords, RECORDS_GATEWAY, type ObjectMeta, type RecordsGateway } from '../common/records-gateway';
import { tenantDir } from '../common/storage';
import { createGridWriter } from '../import-export/spreadsheet';
import { valueToCell } from '../import-export/field-values';
import type { GroupSpec } from './aggregate';
import { ReportBodySchema, UpdateReportSchema } from './dashboard.schemas';
import { simplePdf } from './pdf';
import { reportToGrid, runReport, validateReportDef, type ReportDef, type ReportResult } from './report-engine';

export const MAX_REPORT_ROWS = 100_000;

export type ReportRow = {
  id: string; name: string; type: 'TABULAR' | 'SUMMARY' | 'MATRIX'; objectId: string; columns: string[];
  groupings: { rows: GroupSpec[]; columns: GroupSpec[] }; aggregates: ReportDef['aggregates']; filter: Filter; ownerMemberId: string | null;
};
const COLS = sql`id, name, type, object_id as "objectId", columns, groupings, aggregates, filter, owner_member_id as "ownerMemberId"`;
const json = (v: unknown) => JSON.stringify(v);

export type RenderedReport = { filename: string; contentType: string; content: Buffer };
const TYPES = { CSV: 'text/csv; charset=utf-8', XLSX: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', PDF: 'application/pdf' } as const;

@Injectable()
export class ReportService {
  constructor(
    private readonly db: DbService,
    @Inject(RECORDS_GATEWAY) private readonly gateway: RecordsGateway,
  ) {}

  list(ctx: RequestContext): Promise<ReportRow[]> {
    return this.db.withTenantTx(ctx, (tx) => rows<ReportRow>(tx, sql`select ${COLS} from report order by name`));
  }

  async get(ctx: RequestContext, id: string): Promise<ReportRow> {
    const r = await this.db.withTenantTx(ctx, (tx) => row<ReportRow>(tx, sql`select ${COLS} from report where id = ${id}`));
    if (!r) throw new NotFoundException('Report not found');
    return r;
  }

  private check(def: ReportDef): void {
    const errs = validateReportDef(def);
    if (errs.length) throw badRequest(errs.join('; '), errs.map((message) => ({ field: 'report', message })));
  }

  async create(ctx: RequestContext, input: z.infer<typeof ReportBodySchema>): Promise<ReportRow> {
    this.check(input);
    return this.db.withTenantTx(ctx, async (tx) => {
      const r = await row<ReportRow>(
        tx,
        sql`insert into report (tenant_id, name, type, object_id, columns, groupings, aggregates, filter, owner_member_id)
          values (${ctx.tenantId}, ${input.name}, ${input.type}, ${input.objectId}, ${json(input.columns)}::jsonb, ${json(input.groupings)}::jsonb,
            ${json(input.aggregates)}::jsonb, ${json(input.filter)}::jsonb, ${ctx.memberId}) returning ${COLS}`,
      );
      return r!;
    });
  }

  async update(ctx: RequestContext, id: string, input: z.infer<typeof UpdateReportSchema>): Promise<ReportRow> {
    const cur = await this.get(ctx, id);
    if (cur.ownerMemberId && cur.ownerMemberId !== ctx.memberId && !ctx.permissionFlags.has('VIEWS')) throw new ForbiddenException('You cannot edit this report');
    const n = { ...cur, ...Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)) } as ReportRow;
    this.check(n);
    return this.db.withTenantTx(ctx, async (tx) => {
      const r = await row<ReportRow>(
        tx,
        sql`update report set name = ${n.name}, type = ${n.type}, object_id = ${n.objectId}, columns = ${json(n.columns)}::jsonb, groupings = ${json(n.groupings)}::jsonb,
          aggregates = ${json(n.aggregates)}::jsonb, filter = ${json(n.filter)}::jsonb, updated_at = now() where id = ${id} returning ${COLS}`,
      );
      return r!;
    });
  }

  async remove(ctx: RequestContext, id: string): Promise<void> {
    const cur = await this.get(ctx, id);
    if (cur.ownerMemberId && cur.ownerMemberId !== ctx.memberId && !ctx.permissionFlags.has('VIEWS')) throw new ForbiddenException('You cannot delete this report');
    await this.db.withTenantTx(ctx, async (tx) => {
      await tx.execute(sql`delete from report_schedule where target_type = 'REPORT' and target_id = ${id}`);
      await tx.execute(sql`delete from report where id = ${id}`);
    });
  }

  async run(ctx: RequestContext, id: string, overrideFilter?: Filter): Promise<{ report: ReportRow; result: ReportResult; totalRows: number; truncated: boolean; data: unknown[] }> {
    const report = await this.get(ctx, id);
    const obj = await this.gateway.getObject(ctx, report.objectId);
    const filters = [report.filter, overrideFilter].filter((f): f is Filter => !!f && Object.keys(f).length > 0);
    const filter = filters.length > 1 ? ({ and: filters } as Filter) : filters[0];
    const data: unknown[] = [];
    let truncated = false;
    outer: for await (const page of iterateRecords(this.gateway, ctx, obj.apiName, { filter })) {
      for (const r of page) {
        if (data.length >= MAX_REPORT_ROWS) { truncated = true; break outer; }
        data.push(r);
      }
    }
    const result = runReport(data, { ...report, tz: ctx.timeZone });
    return { report, result, totalRows: data.length, truncated, data };
  }

  /** Column headers use field labels; select options use option labels. */
  private labelFor(obj: ObjectMeta, path: string): string {
    return obj.fields.find((f) => f.apiName === path.split('.')[0])?.label ?? path;
  }

  async render(ctx: RequestContext, id: string, format: 'CSV' | 'XLSX' | 'PDF'): Promise<RenderedReport> {
    const { report, result, data } = await this.run(ctx, id);
    const obj = await this.gateway.getObject(ctx, report.objectId);
    const grid = reportToGrid(result, report.groupings.rows.map((g) => this.labelFor(obj, g.field)));
    if (result.type === 'TABULAR') {
      grid.header = report.columns.map((c) => this.labelFor(obj, c));
      grid.rows = data.map((rec) =>
        report.columns.map((c) => {
          const f = obj.fields.find((x) => x.apiName === c);
          return f ? valueToCell(f, (rec as Record<string, unknown>)[c]) : getPath(rec, c) ?? null;
        }),
      );
    }
    const safe = report.name.replace(/[^\w.-]+/g, '_').slice(0, 60) || 'report';
    if (format === 'PDF') return { filename: `${safe}.pdf`, contentType: TYPES.PDF, content: simplePdf(report.name, grid.header, grid.rows) };
    const dir = await tenantDir(ctx.tenantId, 'reports');
    const path = join(dir, `${randomUUID()}.${format.toLowerCase()}`);
    const w = createGridWriter(format, path, report.name);
    await w.writeRow(grid.header);
    for (const r of grid.rows) await w.writeRow(r);
    await w.finish();
    try {
      return { filename: `${safe}.${format.toLowerCase()}`, contentType: TYPES[format], content: await readFile(path) };
    } finally {
      await rm(path, { force: true });
    }
  }
}
