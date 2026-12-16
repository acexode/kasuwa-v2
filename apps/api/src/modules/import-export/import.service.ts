import { appendFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DbService, row, rows } from '../../core/db/db.service';
import { badRequest } from '../../core/http/problem';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { JobsService } from '../common/jobs.service';
import { RECORDS_GATEWAY, type RecordsGateway } from '../common/records-gateway';
import { assertInsideDataDir, tenantDir } from '../common/storage';
import { csvLine } from './csv';
import { fromActor } from './export.service';
import { isImportable } from './field-values';
import { autoMap, previewValidation, runImport, validateMapping, type ColumnMapping, type ImportCounters, type ImportOptions } from './import-engine';
import { fileKind, listSheets, readRows, type SourceRow } from './spreadsheet';

export const MappingSchema = z.array(z.object({ column: z.number().int().min(0), target: z.string().nullable() })).max(500);
export const ImportOptionsSchema = z.object({
  dedup: z.enum(['create', 'skip', 'update']).default('create'),
  matchOn: z.array(z.string()).max(5).optional(),
  dateFormat: z.enum(['DMY', 'MDY']).optional(),
  defaultCurrency: z.string().regex(/^[A-Z]{3}$/).optional(),
});
export const ConfigureSchema = z.object({
  sheet: z.string().nullish(),
  headerRow: z.number().int().min(1).max(100).default(1),
  mapping: MappingSchema.optional(),
  options: ImportOptionsSchema.optional(),
});

export type ImportJobRow = {
  id: string; objectId: string; fileName: string; sheet: string | null; headerRow: number; mapping: ColumnMapping[];
  options: ImportOptions & { lastRow?: number; actor?: unknown };
  status: 'UPLOADED' | 'QUEUED' | 'RUNNING' | 'DONE' | 'FAILED'; totalRows: number | null; processedRows: number; createdRows: number;
  updatedRows: number; skippedRows: number; errorRows: number; rejectedPath: string | null; error: string | null; createdAt: string; finishedAt: string | null;
};
const COLS = sql`id, object_id as "objectId", file_name as "fileName", sheet, header_row as "headerRow", mapping, options, status, total_rows as "totalRows",
  processed_rows as "processedRows", created_rows as "createdRows", updated_rows as "updatedRows", skipped_rows as "skippedRows", error_rows as "errorRows",
  rejected_path as "rejectedPath", error, created_at as "createdAt", finished_at as "finishedAt"`;
const PUBLIC_OPTIONS_STRIP = ['actor', 'lastRow'] as const;
const json = (v: unknown) => JSON.stringify(v);

const strip = (j: ImportJobRow): ImportJobRow => {
  const o = { ...j.options } as Record<string, unknown>;
  for (const k of PUBLIC_OPTIONS_STRIP) delete o[k];
  return { ...j, options: o as ImportJobRow['options'] };
};

@Injectable()
export class ImportService {
  constructor(
    private readonly db: DbService,
    private readonly jobs: JobsService,
    @Inject(RECORDS_GATEWAY) private readonly gateway: RecordsGateway,
  ) {
    jobs.register('import', (d) => this.run(String(d.tenantId), String(d.jobId)));
  }

  private assertAllowed(ctx: RequestContext): void {
    if (!ctx.permissionFlags.has('IMPORT_CSV')) throw new ForbiddenException('You do not have permission to import data');
  }

  private async load(ctx: RequestContext, id: string): Promise<ImportJobRow & { sourcePath: string }> {
    const j = await this.db.withTenantTx(ctx, (tx) => row<ImportJobRow & { sourcePath: string }>(tx, sql`select ${COLS}, source_path as "sourcePath" from import_job where id = ${id}`));
    if (!j) throw new NotFoundException('Import not found');
    return j;
  }

  async get(ctx: RequestContext, id: string): Promise<ImportJobRow> {
    const { sourcePath: _s, ...j } = await this.load(ctx, id);
    return strip(j);
  }

  /** Registers an uploaded file (already stored under the data directory by the controller). */
  async createFromUpload(ctx: RequestContext, input: { object: string; path: string; fileName: string }): Promise<ImportJobRow & { sheets: string[] }> {
    this.assertAllowed(ctx);
    const kind = fileKind(input.fileName);
    const path = assertInsideDataDir(input.path);
    const obj = await this.gateway.getObject(ctx, input.object);
    const sheets = await listSheets(path, kind);
    const job = await this.db.withTenantTx(ctx, async (tx) =>
      (await row<ImportJobRow>(
        tx,
        sql`insert into import_job (tenant_id, member_id, object_id, source_path, file_name, sheet, options)
          values (${ctx.tenantId}, ${ctx.memberId}, ${obj.id}, ${path}, ${input.fileName}, ${sheets[0] ?? null}, ${json({ dedup: 'create' })}::jsonb) returning ${COLS}`,
      ))!,
    );
    return { ...strip(job), sheets };
  }

  /** First rows of a sheet plus a suggested mapping, so the wizard can show the header-row and mapping steps. */
  async preview(ctx: RequestContext, id: string, q: { sheet?: string; headerRow?: number }) {
    const job = await this.load(ctx, id);
    const obj = await this.gateway.getObject(ctx, job.objectId);
    const sheet = q.sheet ?? job.sheet ?? undefined;
    const headerRow = q.headerRow ?? job.headerRow;
    const sample: SourceRow[] = [];
    let totalRows = 0; // data rows after the header, so the wizard can show the real size of the file
    for await (const r of readRows(job.sourcePath, fileKind(job.fileName), { sheet })) {
      if (sample.length < headerRow + 20) sample.push(r);
      if (r.rowNumber > headerRow) totalRows++;
    }
    const header = sample.find((r) => r.rowNumber === headerRow)?.cells.map((c) => String(c ?? '').trim()) ?? [];
    const sheets = await listSheets(job.sourcePath, fileKind(job.fileName));
    return {
      sheets, sheet: sheet ?? sheets[0] ?? null, headerRow, header, totalRows,
      rows: sample.filter((r) => r.rowNumber > headerRow).map((r) => ({ rowNumber: r.rowNumber, cells: r.cells.map((c) => (c instanceof Date ? c.toISOString() : (c ?? ''))) })),
      suggestedMapping: autoMap(header, obj),
      fields: obj.fields.filter(isImportable).map((f) => ({ apiName: f.apiName, label: f.label, type: f.type, isNullable: f.isNullable !== false })),
      duplicateCriteria: obj.duplicateCriteria,
    };
  }

  async configure(ctx: RequestContext, id: string, input: z.infer<typeof ConfigureSchema>): Promise<ImportJobRow> {
    this.assertAllowed(ctx);
    const job = await this.load(ctx, id);
    if (job.status !== 'UPLOADED') throw badRequest('This import has already started');
    const obj = await this.gateway.getObject(ctx, job.objectId);
    const mapping = input.mapping ?? job.mapping;
    const errs = validateMapping(mapping, obj);
    if (errs.length) throw badRequest(errs[0]!, errs.map((message) => ({ field: 'mapping', message })));
    const options = { ...job.options, ...(input.options ?? {}) };
    const updated = await this.db.withTenantTx(ctx, (tx) =>
      row<ImportJobRow>(tx, sql`update import_job set sheet = ${input.sheet ?? job.sheet}, header_row = ${input.headerRow}, mapping = ${json(mapping)}::jsonb, options = ${json(options)}::jsonb where id = ${id} returning ${COLS}`),
    );
    return strip(updated!);
  }

  /** Dry run over the first `limit` data rows: reports the rows that would be rejected. Writes nothing. */
  async validate(ctx: RequestContext, id: string, limit = 500) {
    const job = await this.load(ctx, id);
    const obj = await this.gateway.getObject(ctx, job.objectId);
    if (!job.mapping.some((m) => m.target)) throw badRequest('Map at least one column first');
    const sample: SourceRow[] = [];
    for await (const r of readRows(job.sourcePath, fileKind(job.fileName), { sheet: job.sheet ?? undefined })) {
      if (r.rowNumber <= job.headerRow) continue;
      sample.push(r);
      if (sample.length >= limit) break;
    }
    const res = previewValidation(sample, job.mapping, obj, job.options);
    const bad = res.filter((r) => r.errors.length);
    return { checked: res.length, valid: res.length - bad.length, invalid: bad.length, errors: bad.slice(0, 50).map((r) => ({ rowNumber: r.rowNumber, errors: r.errors })) };
  }

  async start(ctx: RequestContext, id: string): Promise<ImportJobRow> {
    this.assertAllowed(ctx);
    const job = await this.load(ctx, id);
    if (job.status !== 'UPLOADED' && job.status !== 'FAILED') throw badRequest('This import has already started');
    if (!job.mapping.some((m) => m.target)) throw badRequest('Map at least one column first');
    const actor = { userId: ctx.userId, memberId: ctx.memberId, roleIds: ctx.roleIds, programmeIds: ctx.programmeIds, flags: [...ctx.permissionFlags], tz: ctx.timeZone, locale: ctx.locale };
    const updated = await this.db.withTenantTx(ctx, (tx) =>
      row<ImportJobRow>(tx, sql`update import_job set status = 'QUEUED', error = null, options = options || ${json({ actor })}::jsonb where id = ${id} returning ${COLS}`),
    );
    await this.jobs.enqueue('import', { tenantId: ctx.tenantId, jobId: id });
    return strip(updated!);
  }

  /** Worker entry point. Resumable: a retry continues after the last committed batch. */
  async run(tenantId: string, jobId: string): Promise<void> {
    const sys = systemContext(tenantId);
    const job = await this.db.withTenantTx(sys, (tx) => row<ImportJobRow & { sourcePath: string; rejectedPath: string | null }>(tx, sql`select ${COLS}, source_path as "sourcePath" from import_job where id = ${jobId}`));
    if (!job || job.status === 'DONE') return;
    const actor = (job.options as { actor?: Parameters<typeof fromActor>[1] }).actor;
    const ctx = actor ? fromActor(tenantId, actor) : sys;
    const set = (frag: ReturnType<typeof sql>) => this.db.withTenantTx(sys, (tx) => tx.execute(sql`update import_job set ${frag} where id = ${jobId}`));
    try {
      const obj = await this.gateway.getObject(ctx, job.objectId);
      const kind = fileKind(job.fileName);
      const resume = job.options.lastRow ?? job.headerRow;
      if (job.totalRows === null) {
        let n = 0;
        for await (const r of readRows(job.sourcePath, kind, { sheet: job.sheet ?? undefined })) if (r.rowNumber > job.headerRow) n++;
        await set(sql`total_rows = ${n}`);
      }
      await set(sql`status = 'RUNNING'`);
      let rejectedPath = job.rejectedPath;
      if (!rejectedPath) {
        rejectedPath = join(await tenantDir(tenantId, 'imports'), `${jobId}-rejected.csv`);
        const headerCells = (await (async () => { for await (const r of readRows(job.sourcePath, kind, { sheet: job.sheet ?? undefined })) if (r.rowNumber === job.headerRow) return r.cells; return []; })()).map((c) => String(c ?? ''));
        await writeFile(rejectedPath, '﻿' + csvLine([...headerCells, 'Row', 'Error']));
        await set(sql`rejected_path = ${rejectedPath}`);
      }
      const counters: ImportCounters = { processed: job.processedRows, created: job.createdRows, updated: job.updatedRows, skipped: job.skippedRows, errors: job.errorRows };
      const { actor: _a, lastRow: _l, ...opts } = job.options;
      await runImport({
        rows: readRows(job.sourcePath, kind, { sheet: job.sheet ?? undefined }),
        headerRow: job.headerRow, mapping: job.mapping, object: obj, gateway: this.gateway, ctx, options: opts as ImportOptions,
        resumeAfterRow: resume, counters,
        onReject: async (errs) => void (await appendFile(rejectedPath!, errs.map((e) => csvLine([...e.cells.map((c) => (c instanceof Date ? c.toISOString() : c)), e.rowNumber, e.message])).join(''))),
        onBatch: async (c, lastRow) => {
          await set(sql`processed_rows = ${c.processed}, created_rows = ${c.created}, updated_rows = ${c.updated}, skipped_rows = ${c.skipped}, error_rows = ${c.errors}, options = options || ${json({ lastRow })}::jsonb`);
        },
      });
      await set(sql`status = 'DONE', finished_at = now()`);
    } catch (e) {
      await set(sql`status = 'FAILED', error = ${(e as Error).message.slice(0, 500)}`);
      throw e;
    }
  }

  async rejectedFile(ctx: RequestContext, id: string): Promise<{ path: string; filename: string }> {
    const j = await this.db.withTenantTx(ctx, (tx) => row<{ rejectedPath: string | null; fileName: string }>(tx, sql`select rejected_path as "rejectedPath", file_name as "fileName" from import_job where id = ${id}`));
    if (!j?.rejectedPath) throw new NotFoundException('No rejected rows file');
    return { path: assertInsideDataDir(j.rejectedPath), filename: `rejected-${j.fileName.replace(/\.[^.]+$/, '')}.csv` };
  }

  // ---- saved mapping templates ----
  listTemplates(ctx: RequestContext, objectId: string) {
    return this.db.withTenantTx(ctx, (tx) => rows(tx, sql`select id, object_id as "objectId", name, mapping, options from import_template where object_id = ${objectId} order by name`));
  }

  async saveTemplate(ctx: RequestContext, input: { objectId: string; name: string; mapping: ColumnMapping[]; options?: Record<string, unknown> }) {
    return this.db.withTenantTx(ctx, (tx) =>
      row(tx, sql`insert into import_template (tenant_id, object_id, name, mapping, options) values (${ctx.tenantId}, ${input.objectId}, ${input.name}, ${json(input.mapping)}::jsonb, ${json(input.options ?? {})}::jsonb)
        returning id, object_id as "objectId", name, mapping, options`),
    );
  }

  async deleteTemplate(ctx: RequestContext, id: string): Promise<void> {
    await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`delete from import_template where id = ${id}`));
  }
}
