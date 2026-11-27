import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { DbService, rows, type Tx } from '../src/core/db/db.service';
import { loadConfig } from '../src/core/config/config';
import { systemContext, type RequestContext } from '../src/core/request-context/request-context';
import { loadObjectDefs, type ObjectDefs } from '../src/modules/metadata-advanced/object-def';

export type S3Fixture = { db: DbService; tenantId: string; ctx: RequestContext; close: () => Promise<void> };

/** Creates an isolated tenant through the owner pool and returns a system context for it. */
export async function createTenant(slugPrefix = 's3'): Promise<S3Fixture> {
  const db = new DbService(loadConfig());
  const slug = `${slugPrefix}-${randomUUID().slice(0, 8)}`;
  const res = await db.ownerPool.query('insert into tenant (slug, name) values ($1, $1) returning id', [slug]);
  const tenantId = res.rows[0].id as string;
  return { db, tenantId, ctx: systemContext(tenantId), close: () => db.onApplicationShutdown() };
}

export type FieldInput = {
  apiName: string; type: string; isSystem?: boolean; settings?: Record<string, unknown>;
  options?: unknown; relation?: unknown; isNullable?: boolean; isUnique?: boolean; isActive?: boolean;
};

export async function addObject(
  tx: Tx, tenantId: string,
  o: { apiName: string; storage: 'table' | 'generic'; table?: string; system?: boolean; duplicateCriteria?: unknown },
  fields: FieldInput[],
): Promise<string> {
  const id = randomUUID();
  await tx.execute(sql`insert into object_metadata (id, tenant_id, universal_id, api_name, label_singular, label_plural, is_system, is_custom, storage, table_name, duplicate_criteria)
    values (${id}, ${tenantId}, ${randomUUID()}, ${o.apiName}, ${o.apiName}, ${o.apiName}, ${!!o.system}, ${!o.system}, ${o.storage}, ${o.table ?? 'custom_record'}, ${JSON.stringify(o.duplicateCriteria ?? [])}::jsonb)`);
  let pos = 0;
  for (const f of fields) {
    await tx.execute(sql`insert into field_metadata (tenant_id, object_id, universal_id, api_name, label, type, is_system, is_custom, settings, options, relation, is_nullable, is_unique, is_active, position)
      values (${tenantId}, ${id}, ${randomUUID()}, ${f.apiName}, ${f.apiName}, ${f.type}, ${!!f.isSystem}, ${!f.isSystem},
        ${JSON.stringify(f.settings ?? {})}::jsonb, ${f.options ? JSON.stringify(f.options) : null}::jsonb,
        ${f.relation ? JSON.stringify(f.relation) : null}::jsonb, ${f.isNullable ?? true}, ${f.isUnique ?? false}, ${f.isActive ?? true}, ${pos++})`);
  }
  return id;
}

export async function defsOf(f: S3Fixture): Promise<ObjectDefs> {
  return f.db.withTenantTx(f.ctx, (tx) => loadObjectDefs(tx));
}

export async function q<T = Record<string, unknown>>(f: S3Fixture, query: ReturnType<typeof sql>): Promise<T[]> {
  return f.db.withTenantTx(f.ctx, (tx) => rows<T>(tx, query));
}

/** Creates a business unit and one programme per name; returns programme ids in order. */
export async function addProgrammes(tx: Tx, tenantId: string, names: string[]): Promise<string[]> {
  const bu = randomUUID();
  await tx.execute(sql`insert into business_unit (id, tenant_id, name) values (${bu}, ${tenantId}, 'bu')`);
  const ids: string[] = [];
  for (const [i, name] of names.entries()) {
    const id = randomUUID();
    await tx.execute(sql`insert into programme (id, tenant_id, business_unit_id, name, slug, is_default) values (${id}, ${tenantId}, ${bu}, ${name}, ${`p${i}`}, ${i === 0})`);
    ids.push(id);
  }
  return ids;
}
