import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Filter, ObjectAction } from '@kasuwa/shared';
import { DbService, rows, toIso } from '../../../core/db/db.service';
import { MetadataService } from '../../../core/metadata/metadata.service';
import { PermissionService } from '../../../core/permissions/permission.service';
import { RecordsService } from '../../../core/records/records.service';
import type { RequestContext } from '../../../core/request-context/request-context';
import type { ObjectInfo, PermissionPort, RecordData, RecordGateway } from '../ports';

/** Field types whose text can be searched with `contains`, and the subfield path to use. */
const SEARCHABLE: Record<string, string[]> = { TEXT: [''], FULL_NAME: ['.firstName', '.lastName'], EMAILS: ['.primaryEmail'], PHONES: ['.primaryPhoneNumber'] };

/**
 * Binds the AI module's `RecordGateway` to the foundation. Every call goes through `RecordsService`, which
 * enforces the caller's object and field permissions, writes outbox events and honours RLS.
 */
@Injectable()
export class FoundationRecordGateway implements RecordGateway {
  constructor(
    private readonly dbs: DbService,
    private readonly records: RecordsService,
    private readonly metadata: MetadataService,
  ) {}

  async listObjects(ctx: RequestContext): Promise<ObjectInfo[]> {
    const objects = await this.metadata.listObjects(ctx);
    return objects
      .filter((o) => o.isActive)
      .map((o) => ({
        apiName: o.apiName,
        label: o.labelSingular,
        fields: o.fields.filter((f) => f.isActive).map((f) => ({ apiName: f.apiName, label: f.label, type: f.type, sensitive: f.settings?.sensitive === true })),
      }));
  }

  async search(ctx: RequestContext, a: { query: string; object?: string; limit?: number }) {
    const limit = a.limit ?? 10;
    const objects = (await this.metadata.listObjects(ctx)).filter((o) => o.isActive && !['timelineActivity', 'noteTarget', 'taskTarget'].includes(o.apiName) && (!a.object || o.apiName === a.object));
    const out: Array<{ object: string; record: RecordData }> = [];
    for (const o of objects) {
      const clauses: Filter[] = [];
      for (const f of o.fields) {
        for (const sub of SEARCHABLE[f.type] ?? []) clauses.push({ [`${f.apiName}${sub}`]: { contains: a.query } } as Filter);
        if (clauses.length >= 6) break;
      }
      if (!clauses.length) continue;
      try {
        const res = await this.dbs.withTenantTx(ctx, (tx) => this.records.list(tx, ctx, o.apiName, { filter: a.query ? ({ or: clauses } as Filter) : undefined, limit }));
        for (const r of res.data) out.push({ object: o.apiName, record: r });
      } catch {
        // An object the caller cannot read is simply skipped from a cross-object search.
      }
      if (out.length >= limit) break;
    }
    return out.slice(0, limit);
  }

  async query(ctx: RequestContext, object: string, a: { filter?: unknown; sort?: unknown; limit?: number }) {
    const res = await this.dbs.withTenantTx(ctx, (tx) => this.records.list(tx, ctx, object, { filter: a.filter as Filter | undefined, sort: a.sort as never, limit: a.limit }));
    return res.data;
  }

  async get(ctx: RequestContext, object: string, id: string) {
    return this.dbs.withTenantTx(ctx, (tx) => this.records.get(tx, ctx, object, id)).catch(() => null);
  }
  create(ctx: RequestContext, object: string, data: Record<string, unknown>) {
    return this.dbs.withTenantTx(ctx, (tx) => this.records.create(tx, ctx, object, data));
  }
  update(ctx: RequestContext, object: string, id: string, data: Record<string, unknown>) {
    return this.dbs.withTenantTx(ctx, (tx) => this.records.update(tx, ctx, object, id, data));
  }
  async remove(ctx: RequestContext, object: string, id: string) {
    await this.dbs.withTenantTx(ctx, (tx) => this.records.softDelete(tx, ctx, object, id));
  }

  async timeline(ctx: RequestContext, object: string, id: string) {
    await this.dbs.withTenantTx(ctx, (tx) => this.records.get(tx, ctx, object, id)); // read permission and visibility
    const r = await this.dbs.withTenantTx(ctx, (tx) =>
      rows<{ name: string; properties: unknown; happened_at: string; linked_cached_name: string | null }>(
        tx,
        sql`select name, properties, happened_at, linked_cached_name from timeline_activity where target_object = ${object} and target_id = ${id} and deleted_at is null order by happened_at desc limit 50`,
      ),
    );
    return r.map((x) => ({ kind: x.name, at: toIso(x.happened_at), text: [x.linked_cached_name, x.properties ? JSON.stringify(x.properties) : ''].filter(Boolean).join(' ').slice(0, 400) }));
  }
}

@Injectable()
export class FoundationPermissionPort implements PermissionPort {
  constructor(private readonly permissions: PermissionService) {}
  assertObject(ctx: RequestContext, object: string, action: ObjectAction): Promise<void> {
    return this.permissions.assertObject(ctx, object, action);
  }
}
