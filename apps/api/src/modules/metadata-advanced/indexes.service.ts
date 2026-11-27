import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DbService, row, rows } from '../../core/db/db.service';
import { conflict, notFound, unprocessable } from '../../core/http/problem';
import type { RequestContext } from '../../core/request-context/request-context';
import { columnOf } from './field-sql';
import { loadObjectDefs, type FieldDef, type ObjectDef } from './object-def';

export const MAX_INDEX_FIELDS = 4;
export const MAX_INDEXES_PER_OBJECT = 10;
/** Only scalar values: composite and relational types have no single comparable column. */
export const INDEXABLE_TYPES = new Set(['TEXT', 'NUMBER', 'NUMERIC', 'BOOLEAN', 'DATE', 'DATE_TIME', 'SELECT', 'RATING', 'UUID', 'RELATION', 'DURATION']);

export const IndexInput = z.object({
  fieldIds: z.array(z.string().uuid()).min(1).max(MAX_INDEX_FIELDS),
  unique: z.boolean().default(false),
});

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const NAME_RE = /^kx_[0-9a-f]{20}$/;
const UUID_IN_DEF = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/;

export type ObjectIndex = {
  name: string;
  /** Custom indexes can be deleted; the platform's own cannot. */
  managed: boolean;
  id: string | null;
  fields: string[];
  unique: boolean;
  status: 'building' | 'ready' | 'failed' | 'system';
  error: string | null;
  definition: string | null;
  createdAt: string | null;
};

type RegRow = { id: string; index_name: string; field_ids: string[]; is_unique: boolean; status: 'building' | 'ready' | 'failed'; error: string | null; created_at: string };

/** SQL expression for one field inside an index. Key names are re-validated because DDL cannot take bind parameters. */
export function indexExpression(object: ObjectDef, f: FieldDef): string {
  if (!/^[a-z][a-zA-Z0-9]{0,62}$/.test(f.apiName)) throw unprocessable(`Field ${f.apiName} has an unsafe name`);
  if (!f.isCustom) {
    const col = columnOf(f);
    if (!/^[a-z_][a-z0-9_]*$/.test(col)) throw unprocessable(`Field ${f.apiName} has an unsafe column`);
    return `"${col}"`;
  }
  return `((${object.storage === 'generic' ? 'data' : 'custom'}->>'${f.apiName}'))`;
}

/** Full DDL. Partial on the tenant (and object, for generic storage) so one tenant's index never taxes or constrains another. */
export function buildIndexSql(o: { name: string; unique: boolean; tenantId: string; object: ObjectDef; fields: FieldDef[] }): string {
  if (!NAME_RE.test(o.name) || !UUID_RE.test(o.tenantId) || !UUID_RE.test(o.object.id)) throw unprocessable('Unsafe index definition');
  const table = o.object.storage === 'generic' ? 'custom_record' : o.object.tableName;
  if (!/^[a-z_][a-z0-9_]*$/.test(table)) throw unprocessable('Unsafe table name');
  const where = [`tenant_id = '${o.tenantId}'`, ...(o.object.storage === 'generic' ? [`object_id = '${o.object.id}'`] : []), 'deleted_at IS NULL'].join(' AND ');
  return `CREATE ${o.unique ? 'UNIQUE ' : ''}INDEX CONCURRENTLY "${o.name}" ON "${table}" (${o.fields.map((f) => indexExpression(o.object, f)).join(', ')}) WHERE ${where}`;
}

@Injectable()
export class ObjectIndexService {
  constructor(private readonly dbs: DbService) {}

  async list(ctx: RequestContext, objectId: string): Promise<ObjectIndex[]> {
    return this.dbs.withTenantTx(ctx, async (tx) => {
      const defs = await loadObjectDefs(tx);
      const object = defs.byId.get(objectId);
      if (!object) throw notFound('Object not found');
      const names = new Map(object.fields.map((f) => [f.id, f.apiName]));
      const regs = await rows<RegRow>(tx, sql`select id, index_name, field_ids, is_unique, status, error, created_at from object_index where object_id = ${objectId} order by created_at`);
      const table = object.storage === 'generic' ? 'custom_record' : object.tableName;
      // Other workspaces' partial indexes live on the same table; hide anything carrying a uuid literal.
      const sys = await rows<{ indexname: string; indexdef: string }>(tx, sql`select indexname, indexdef from pg_indexes where schemaname = current_schema() and tablename = ${table} and indexname not like 'kx%' order by indexname`);
      return [
        ...sys.filter((s) => !UUID_IN_DEF.test(s.indexdef)).map<ObjectIndex>((s) => ({
          name: s.indexname, managed: false, id: null, fields: [], unique: /CREATE UNIQUE/i.test(s.indexdef), status: 'system', error: null, definition: s.indexdef, createdAt: null,
        })),
        ...regs.map<ObjectIndex>((r) => ({
          name: r.index_name, managed: true, id: r.id, fields: r.field_ids.map((id) => names.get(id) ?? id), unique: r.is_unique, status: r.status, error: r.error, definition: null, createdAt: r.created_at,
        })),
      ];
    });
  }

  async create(ctx: RequestContext, objectId: string, raw: z.input<typeof IndexInput>): Promise<ObjectIndex> {
    const input = IndexInput.parse(raw);
    const { id, name, object, fields } = await this.dbs.withTenantTx(ctx, async (tx) => {
      const defs = await loadObjectDefs(tx);
      const object = defs.byId.get(objectId);
      if (!object) throw notFound('Object not found');
      if (new Set(input.fieldIds).size !== input.fieldIds.length) throw unprocessable('A field can appear only once in an index');
      const fields = input.fieldIds.map((fid) => {
        const f = object.fields.find((x) => x.id === fid);
        if (!f || !f.isActive) throw unprocessable('Field not found on this object');
        if (!INDEXABLE_TYPES.has(f.type)) throw unprocessable(`${f.apiName} (${f.type}) cannot be indexed; only simple value fields can`);
        return f;
      });
      const existing = await rows<{ field_ids: string[]; is_unique: boolean }>(tx, sql`select field_ids, is_unique from object_index where object_id = ${objectId} and status <> 'failed'`);
      if (existing.length >= MAX_INDEXES_PER_OBJECT) throw unprocessable(`An object can have at most ${MAX_INDEXES_PER_OBJECT} custom indexes`);
      if (existing.some((e) => e.is_unique === input.unique && e.field_ids.join() === input.fieldIds.join())) throw conflict('An index on these fields already exists');
      const id = randomUUID();
      const name = `kx_${id.replace(/-/g, '').slice(0, 20)}`;
      await tx.execute(sql`insert into object_index (id, tenant_id, object_id, index_name, field_ids, is_unique, created_by) values (${id}, ${ctx.tenantId}, ${objectId}, ${name}, ${`{${input.fieldIds.join(',')}}`}::uuid[], ${input.unique}, ${ctx.userId})`);
      return { id, name, object, fields };
    });

    // CONCURRENTLY cannot run inside a transaction and the app role does not own the tables, so build on the owner pool.
    const ddl = buildIndexSql({ name, unique: input.unique, tenantId: ctx.tenantId, object, fields });
    const client = await this.dbs.ownerPool.connect();
    let error: string | null = null;
    try {
      await client.query("set statement_timeout = '600000'");
      await client.query(ddl);
    } catch (e) {
      error = (e as { code?: string }).code === '23505' ? 'Existing records contain duplicate values, so a unique index cannot be built' : (e as Error).message;
      // A failed concurrent build leaves an INVALID index behind.
      await client.query(`DROP INDEX CONCURRENTLY IF EXISTS "${name}"`).catch(() => undefined);
    } finally {
      client.release();
    }
    await this.dbs.withTenantTx(ctx, (tx) => tx.execute(sql`update object_index set status = ${error ? 'failed' : 'ready'}, error = ${error} where id = ${id}`));
    if (error) throw unprocessable(error);
    return (await this.list(ctx, objectId)).find((i) => i.id === id)!;
  }

  async remove(ctx: RequestContext, indexId: string): Promise<void> {
    const reg = await this.dbs.withTenantTx(ctx, (tx) => row<{ index_name: string }>(tx, sql`select index_name from object_index where id = ${indexId}`));
    if (!reg || !NAME_RE.test(reg.index_name)) throw notFound('Index not found');
    await this.dbs.ownerPool.query(`DROP INDEX CONCURRENTLY IF EXISTS "${reg.index_name}"`);
    await this.dbs.withTenantTx(ctx, (tx) => tx.execute(sql`delete from object_index where id = ${indexId}`));
  }
}
