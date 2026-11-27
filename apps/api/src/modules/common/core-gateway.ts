import { Injectable } from '@nestjs/common';
import { DbService } from '../../core/db/db.service';
import { notFound } from '../../core/http/problem';
import { MetadataService } from '../../core/metadata/metadata.service';
import { PermissionService } from '../../core/permissions/permission.service';
import { RecordsService } from '../../core/records/records.service';
import type { RequestContext } from '../../core/request-context/request-context';
import type { ObjectMeta, RecordPage, RecordQuery, RecordRow, RecordsGateway } from './records-gateway';

/** Binds S2's `RecordsGateway` to the foundation records, metadata and permission services. One transaction per call. */
@Injectable()
export class CoreRecordsGateway implements RecordsGateway {
  constructor(
    private readonly dbs: DbService,
    private readonly metadata: MetadataService,
    private readonly records: RecordsService,
    private readonly permissions: PermissionService,
  ) {}

  async getObject(ctx: RequestContext, key: string): Promise<ObjectMeta> {
    return this.dbs.withTenantTx(ctx, async (tx) => {
      const idx = await this.metadata.index(ctx.tenantId, tx);
      const obj = idx.object(key) ?? idx.objectById(key);
      if (!obj || !obj.isActive) throw notFound(`Unknown object "${key}"`);
      const readable = await this.permissions.readableFields(ctx, obj.apiName, tx);
      const crit = Array.isArray(obj.duplicateCriteria) ? obj.duplicateCriteria : [];
      return {
        id: obj.id,
        apiName: obj.apiName,
        labelSingular: obj.labelSingular,
        labelPlural: obj.labelPlural,
        labelIdentifierField: obj.labelIdentifierField,
        duplicateCriteria: crit.map((c) => (Array.isArray(c) ? c.map(String) : [String(c)])),
        fields: obj.fields
          .filter((f) => f.isActive && f.type !== 'FORMULA' && readable.has(f.apiName))
          .sort((a, b) => a.position - b.position)
          .map((f) => ({
            id: f.id, apiName: f.apiName, label: f.label, type: f.type, options: f.options, isUnique: f.isUnique,
            isNullable: f.isNullable, isSystem: f.isSystem, readable: true,
            relation: f.relation ? { targetObject: f.relation.targetObject } : null,
          })),
      };
    });
  }

  async query(ctx: RequestContext, object: string, q: RecordQuery): Promise<RecordPage> {
    const res = await this.dbs.withTenantTx(ctx, (tx) =>
      this.records.list(tx, ctx, object, {
        filter: q.filter, cursor: q.cursor ?? undefined, limit: q.limit,
        sort: q.sort?.map((s) => ({ field: s.field, direction: s.dir })),
      }),
    );
    return { rows: res.data as RecordRow[], endCursor: res.pageInfo.endCursor, hasNextPage: res.pageInfo.hasNextPage, totalCount: res.totalCount };
  }

  create(ctx: RequestContext, object: string, data: Record<string, unknown>): Promise<RecordRow> {
    return this.dbs.withTenantTx(ctx, (tx) => this.records.create(tx, ctx, object, data, { source: 'IMPORT' })) as Promise<RecordRow>;
  }

  update(ctx: RequestContext, object: string, id: string, data: Record<string, unknown>): Promise<RecordRow> {
    return this.dbs.withTenantTx(ctx, (tx) => this.records.update(tx, ctx, object, id, data, { source: 'IMPORT' })) as Promise<RecordRow>;
  }

  async softDelete(ctx: RequestContext, object: string, id: string): Promise<void> {
    await this.dbs.withTenantTx(ctx, (tx) => this.records.softDelete(tx, ctx, object, id));
  }

  async restore(ctx: RequestContext, object: string, id: string): Promise<void> {
    await this.dbs.withTenantTx(ctx, async (tx) => void (await this.records.restore(tx, ctx, object, id)));
  }
}
