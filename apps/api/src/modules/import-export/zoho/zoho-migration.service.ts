import { Injectable, NotFoundException } from '@nestjs/common';
import { Inject } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, row, rows } from '../../../core/db/db.service';
import type { RequestContext } from '../../../core/request-context/request-context';
import { RECORDS_GATEWAY, type RecordsGateway } from '../../common/records-gateway';
import { fileKind, readRows } from '../spreadsheet';
import { applyZohoPreset } from './zoho-presets';
import { preflightWarnings } from './preflight';

type JobInfo = { objectId: string; sourcePath: string; fileName: string; sheet: string | null; headerRow: number; mapping: { column: number; target: string | null }[] };

@Injectable()
export class ZohoMigrationService {
  constructor(private readonly db: DbService, @Inject(RECORDS_GATEWAY) private readonly gateway: RecordsGateway) {}

  private async job(ctx: RequestContext, id: string): Promise<JobInfo> {
    const j = await this.db.withTenantTx(ctx, (tx) =>
      row<JobInfo>(tx, sql`select object_id as "objectId", source_path as "sourcePath", file_name as "fileName", sheet, header_row as "headerRow", mapping from import_job where id = ${id}`),
    );
    if (!j) throw new NotFoundException('Import not found');
    return j;
  }

  private async headers(j: JobInfo): Promise<string[]> {
    for await (const r of readRows(j.sourcePath, fileKind(j.fileName), { sheet: j.sheet ?? undefined })) {
      if (r.rowNumber === j.headerRow) return r.cells.map((c) => String(c ?? '').trim());
      if (r.rowNumber > j.headerRow) break;
    }
    return [];
  }

  async applyPreset(ctx: RequestContext, importId: string, presetId: string) {
    const j = await this.job(ctx, importId);
    const obj = await this.gateway.getObject(ctx, j.objectId);
    return applyZohoPreset(presetId, await this.headers(j), obj);
  }

  /** Warnings shown before an import starts. Looks at what the file maps and at what suppression data was already brought over. */
  async preflight(ctx: RequestContext, importId: string, presetId?: string | null) {
    const j = await this.job(ctx, importId);
    const obj = await this.gateway.getObject(ctx, j.objectId);
    const imported = await this.db.withTenantTx(ctx, async (tx) => ({
      kinds: (await rows<{ kind: string }>(tx, sql`select distinct kind from suppression_import`)).map((r) => r.kind),
      existing: (await row<{ n: number }>(tx, sql`select count(*)::int n from email_suppression`))?.n ?? 0,
    }));
    const warnings = preflightWarnings({
      object: obj.apiName, targets: j.mapping.filter((m) => m.target).map((m) => m.target!), headers: await this.headers(j),
      importedKinds: imported.kinds, existingSuppressions: imported.existing, presetId,
    });
    return { ok: !warnings.some((w) => w.severity === 'high'), warnings, suppressionImported: imported.kinds };
  }
}
