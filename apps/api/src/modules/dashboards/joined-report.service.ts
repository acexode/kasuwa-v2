import { ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Filter } from '@kasuwa/shared';
import { sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { DbService, row, rows } from '../../core/db/db.service';
import { badRequest } from '../../core/http/problem';
import type { RequestContext } from '../../core/request-context/request-context';
import { iterateRecords, RECORDS_GATEWAY, type ObjectMeta, type RecordsGateway } from '../common/records-gateway';
import { tenantDir } from '../common/storage';
import { createGridWriter } from '../import-export/spreadsheet';
import { simplePdf } from './pdf';
import { reportToGrid, runReport, type ReportResult } from './report-engine';
import { applyJoin, duplicateAliases, JoinedReportDefSchema, leftKeys, type JoinedReportDef, type Row } from './joined-report.logic';
import type { RenderedReport } from './report.service';

export type JoinedReportRow = { id: string; name: string; definition: JoinedReportDef; ownerMemberId: string | null; createdAt: string; updatedAt: string };
export const MAX_JOINED_ROWS = 20_000;
const KEY_CHUNK = 200;
const COLS = sql`id, name, definition, owner_member_id as "ownerMemberId", created_at as "createdAt", updated_at as "updatedAt"`;
const TYPES = { CSV: 'text/csv; charset=utf-8', XLSX: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', PDF: 'application/pdf' } as const;

@Injectable()
export class JoinedReportService {
  constructor(private readonly db: DbService, @Inject(RECORDS_GATEWAY) private readonly gateway: RecordsGateway) {}

  list(ctx: RequestContext): Promise<JoinedReportRow[]> {
    return this.db.withTenantTx(ctx, (tx) => rows<JoinedReportRow>(tx, sql`select ${COLS} from joined_report order by name`));
  }

  async get(ctx: RequestContext, id: string): Promise<JoinedReportRow> {
    const r = await this.db.withTenantTx(ctx, (tx) => row<JoinedReportRow>(tx, sql`select ${COLS} from joined_report where id = ${id}`));
    if (!r) throw new NotFoundException('Joined report not found');
    return r;
  }

  async create(ctx: RequestContext, name: string, def: JoinedReportDef): Promise<JoinedReportRow> {
    await this.validate(ctx, def);
    return this.db.withTenantTx(ctx, async (tx) => (await row<JoinedReportRow>(tx, sql`insert into joined_report (tenant_id, name, definition, owner_member_id)
      values (${ctx.tenantId}, ${name}, ${JSON.stringify(def)}::jsonb, ${ctx.memberId}) returning ${COLS}`))!);
  }

  async update(ctx: RequestContext, id: string, patch: { name?: string; definition?: JoinedReportDef }): Promise<JoinedReportRow> {
    const cur = await this.get(ctx, id);
    this.assertOwner(ctx, cur);
    const def = patch.definition ?? cur.definition;
    if (patch.definition) await this.validate(ctx, def);
    return this.db.withTenantTx(ctx, async (tx) => (await row<JoinedReportRow>(tx, sql`update joined_report set name = ${patch.name ?? cur.name},
      definition = ${JSON.stringify(def)}::jsonb, updated_at = now() where id = ${id} returning ${COLS}`))!);
  }

  async remove(ctx: RequestContext, id: string): Promise<void> {
    this.assertOwner(ctx, await this.get(ctx, id));
    await this.db.withTenantTx(ctx, async (tx) => {
      await tx.execute(sql`delete from report_schedule where target_type = 'JOINED_REPORT' and target_id = ${id}`);
      await tx.execute(sql`delete from joined_report where id = ${id}`);
    });
  }

  private assertOwner(ctx: RequestContext, r: JoinedReportRow): void {
    if (r.ownerMemberId && r.ownerMemberId !== ctx.memberId && !ctx.permissionFlags.has('VIEWS')) throw new ForbiddenException('You cannot change this report');
  }

  /** Every object, key and column must exist and be readable by the caller: a report cannot name data the caller cannot see. */
  async validate(ctx: RequestContext, def: JoinedReportDef): Promise<Map<string, ObjectMeta>> {
    const dup = duplicateAliases(def);
    if (dup.length) throw badRequest(`Duplicate join alias: ${dup.join(', ')}`);
    const metas = new Map<string, ObjectMeta>();
    const load = async (name: string) => {
      const m = await this.gateway.getObject(ctx, name).catch(() => null);
      if (!m) throw badRequest(`Unknown object "${name}"`, [{ field: 'object', message: 'Unknown or not accessible' }]);
      return m;
    };
    metas.set('$primary', await load(def.primary.object));
    const aliasMeta = new Map<string, ObjectMeta>();
    for (const j of def.joins) {
      const jm = await load(j.object);
      aliasMeta.set(j.alias, jm);
      if (j.right !== 'id' && !jm.fields.some((f) => f.apiName === j.right.split('.')[0])) throw badRequest(`Unknown field "${j.right}" on ${j.object}`);
      const leftHead = j.left.split('.')[0]!;
      const leftMeta = aliasMeta.get(leftHead) ?? metas.get('$primary')!;
      const leftField = aliasMeta.has(leftHead) ? j.left.split('.')[1] : leftHead;
      if (leftField !== 'id' && !leftMeta.fields.some((f) => f.apiName === leftField)) throw badRequest(`Unknown field "${j.left}"`, [{ field: 'left', message: 'Unknown or not readable' }]);
    }
    for (const [k, v] of aliasMeta) metas.set(k, v);
    const primary = metas.get('$primary')!;
    const check = (path: string) => {
      const [head, ...rest] = path.split('.');
      const m = aliasMeta.get(head!);
      const field = m ? rest[0] : head;
      const meta = m ?? primary;
      if (!field || field === 'id' || ['createdAt', 'updatedAt'].includes(field)) return;
      if (!meta.fields.some((f) => f.apiName === field)) throw badRequest(`Unknown or hidden field "${path}"`, [{ field: path, message: 'Unknown or not readable' }]);
    };
    [...def.columns, ...def.groupings.rows.map((g) => g.field), ...def.groupings.columns.map((g) => g.field), ...def.aggregates.flatMap((a) => (a.field ? [a.field] : []))].forEach(check);
    return metas;
  }

  /** Joined rows (every read goes through the records layer, so RLS, programme scope and field permissions apply). */
  async rowsFor(ctx: RequestContext, def: JoinedReportDef): Promise<{ rows: Row[]; truncated: boolean }> {
    let current: Row[] = [];
    let truncated = false;
    outer: for await (const page of iterateRecords(this.gateway, ctx, def.primary.object, { filter: def.primary.filter as Filter | undefined })) {
      for (const r of page) {
        if (current.length >= MAX_JOINED_ROWS) { truncated = true; break outer; }
        current.push(r);
      }
    }
    for (const j of def.joins) {
      const keys = leftKeys(current, j.left);
      const matches: Row[] = [];
      for (let i = 0; i < keys.length; i += KEY_CHUNK) {
        const chunk = keys.slice(i, i + KEY_CHUNK);
        const keyFilter = { [j.right]: { in: chunk } } as Filter;
        const filter = j.filter && Object.keys(j.filter).length ? ({ and: [keyFilter, j.filter as Filter] } as Filter) : keyFilter;
        for await (const page of iterateRecords(this.gateway, ctx, j.object, { filter })) matches.push(...page);
      }
      current = applyJoin(current, matches, j);
      if (current.length > MAX_JOINED_ROWS) { current = current.slice(0, MAX_JOINED_ROWS); truncated = true; }
    }
    return { rows: current, truncated };
  }

  async run(ctx: RequestContext, def: JoinedReportDef): Promise<{ result: ReportResult; totalRows: number; truncated: boolean }> {
    await this.validate(ctx, def);
    const { rows: data, truncated } = await this.rowsFor(ctx, def);
    const columns = def.type === 'TABULAR' && def.columns.length === 0 ? ['id'] : def.columns;
    const result = runReport(data, { type: def.type, columns, groupings: def.groupings, aggregates: def.aggregates, tz: ctx.timeZone });
    return { result, totalRows: data.length, truncated };
  }

  async runSaved(ctx: RequestContext, id: string) {
    const r = await this.get(ctx, id);
    return { report: r, ...(await this.run(ctx, r.definition)) };
  }

  /** Same delivery shapes as plain reports, so schedules can mail a joined report. */
  async render(ctx: RequestContext, id: string, format: 'CSV' | 'XLSX' | 'PDF'): Promise<RenderedReport> {
    const { report, result } = await this.runSaved(ctx, id);
    const grid = reportToGrid(result, report.definition.groupings.rows.map((g) => g.field));
    const safe = report.name.replace(/[^\w.-]+/g, '_').slice(0, 60) || 'joined-report';
    if (format === 'PDF') return { filename: `${safe}.pdf`, contentType: TYPES.PDF, content: simplePdf(report.name, grid.header, grid.rows) };
    const path = join(await tenantDir(ctx.tenantId, 'reports'), `${randomUUID()}.${format.toLowerCase()}`);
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

export { JoinedReportDefSchema };
