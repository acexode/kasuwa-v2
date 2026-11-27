import { Injectable } from '@nestjs/common';
import { zipSync, strToU8 } from 'fflate';
import { DbService } from '../../core/db/db.service';
import { MetadataService } from '../../core/metadata/metadata.service';
import { PermissionService } from '../../core/permissions/permission.service';
import { RecordsService } from '../../core/records/records.service';
import { OutboxService } from '../../core/events/outbox.service';
import type { RequestContext } from '../../core/request-context/request-context';

const PAGE = 200;
const BOM = String.fromCharCode(0xfeff);

/** RFC 4180 field. Objects and arrays are written as JSON. Leading `= + - @` are neutralised against spreadsheet injection. */
export function csvCell(v: unknown): string {
  if (v === null || v === undefined) return '';
  let s = typeof v === 'object' ? JSON.stringify(v) : String(v);
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export const csvRow = (cells: unknown[]): string => cells.map(csvCell).join(',');

export type ExportManifest = {
  version: 1;
  exportedAt: string;
  tenantId: string;
  objects: { apiName: string; label: string; file: string; rowCount: number; fields: { apiName: string; label: string; type: string }[] }[];
};

/** Workspace export: one CSV per readable object plus manifest.json, as a ZIP. Honours object and field permissions. */
@Injectable()
export class ExportService {
  constructor(
    private readonly dbs: DbService,
    private readonly metadata: MetadataService,
    private readonly records: RecordsService,
    private readonly permissions: PermissionService,
    private readonly outbox: OutboxService,
  ) {}

  async build(ctx: RequestContext): Promise<{ zip: Uint8Array; manifest: ExportManifest }> {
    const objects = (await this.metadata.listObjects(ctx)).filter((o) => o.isActive);
    const files: Record<string, Uint8Array> = {};
    const manifest: ExportManifest = { version: 1, exportedAt: new Date().toISOString(), tenantId: ctx.tenantId, objects: [] };

    for (const o of objects) {
      if (!(await this.permissions.objectAccess(ctx, o.apiName)).read) continue;
      const fields = o.fields.filter((f) => f.isActive && f.type !== 'FORMULA');
      const lines = [csvRow(['id', ...fields.filter((f) => f.apiName !== 'id').map((f) => f.apiName)])];
      let count = 0;
      let cursor: string | undefined;
      for (;;) {
        const page = await this.dbs.withTenantTx(ctx, (tx) => this.records.list(tx, ctx, o.apiName, { cursor, limit: PAGE, sort: 'createdAt:asc' }));
        for (const r of page.data) {
          lines.push(csvRow(['id', ...fields.filter((f) => f.apiName !== 'id').map((f) => f.apiName)].map((k) => r[k])));
          count++;
        }
        if (!page.pageInfo.hasNextPage || !page.pageInfo.endCursor) break;
        cursor = page.pageInfo.endCursor;
      }
      const file = `${o.apiName}.csv`;
      files[file] = strToU8(`${BOM}${lines.join('\r\n')}\r\n`);
      manifest.objects.push({
        apiName: o.apiName, label: o.labelPlural, file, rowCount: count,
        fields: fields.map((f) => ({ apiName: f.apiName, label: f.label, type: f.type })),
      });
    }
    files['manifest.json'] = strToU8(JSON.stringify(manifest, null, 2));
    await this.dbs.withTenantTx(ctx, (tx) => this.outbox.emit(tx, ctx, { type: 'export.created', payload: { kind: 'workspace', objects: manifest.objects.map((o) => ({ apiName: o.apiName, rows: o.rowCount })) } }));
    return { zip: zipSync(files, { level: 6 }), manifest };
  }
}
