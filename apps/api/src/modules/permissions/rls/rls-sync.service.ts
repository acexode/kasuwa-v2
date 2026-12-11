import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, row, rows } from '../../../core/db/db.service';
import { compileObjectAccess, FieldKind, FieldResolver, PathHop, RoleRule, RuleCompileError, RuleNode, compilePredicate } from './compiler';

type ObjectRow = { id: string; api_name: string; storage: 'table' | 'generic'; table_name: string | null; is_private: boolean };
type FieldRow = { api_name: string; type: string; is_custom: boolean };
type ColRow = { column_name: string; data_type: string };
export type PathHopConfig = { fromField: string; toObject: string };

const snake = (s: string): string => s.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();

function kindOfColumn(dataType: string): FieldKind {
  if (dataType === 'uuid') return 'uuid';
  if (dataType === 'boolean') return 'boolean';
  if (['integer', 'bigint', 'numeric', 'double precision', 'smallint', 'real'].includes(dataType)) return 'number';
  if (dataType.startsWith('timestamp') || dataType === 'date') return 'timestamp';
  return 'text';
}

function kindOfFieldType(type: string): FieldKind {
  if (['NUMBER', 'NUMERIC', 'RATING', 'POSITION'].includes(type)) return 'number';
  if (type === 'BOOLEAN') return 'boolean';
  if (['DATE', 'DATE_TIME'].includes(type)) return 'timestamp';
  if (type === 'UUID') return 'uuid';
  return 'text';
}

/** Maps a field path (`owner`, `name.firstName`, custom field) to a SQL expression over the row alias `r`. */
export function buildResolver(obj: Pick<ObjectRow, 'storage'>, fields: FieldRow[], cols: ColRow[]): FieldResolver {
  const byName = new Map(fields.map((f) => [f.api_name, f]));
  const colMap = new Map(cols.map((c) => [c.column_name, c]));
  return (path) => {
    const [head, sub, ...rest] = path.split('.');
    if (!head || rest.length > 0 || !/^[A-Za-z][A-Za-z0-9_]*$/.test(head) || (sub !== undefined && !/^[A-Za-z][A-Za-z0-9_]*$/.test(sub))) return null;
    const f = byName.get(head);
    if (!f) return null;
    if (obj.storage === 'generic' || f.is_custom) {
      const base = obj.storage === 'generic' ? 'r.data' : 'r.custom';
      const key = head.replace(/'/g, "''");
      const leaf = sub ? `${base}->'${key}'->>'${sub.replace(/'/g, "''")}'` : `${base}->>'${key}'`;
      const kind = sub ? 'text' : kindOfFieldType(f.type);
      return kind === 'text' ? { expr: leaf, kind } : { expr: `(${leaf})::${kind === 'number' ? 'numeric' : kind === 'boolean' ? 'boolean' : kind === 'uuid' ? 'uuid' : 'timestamptz'}`, kind };
    }
    const col = colMap.get(snake(head)) ?? colMap.get(`${snake(head)}_id`);
    if (!col) return null;
    if (col.data_type === 'jsonb') {
      if (!sub) return null;
      return { expr: `r."${col.column_name}"->>'${sub.replace(/'/g, "''")}'`, kind: 'text' };
    }
    if (sub) return null;
    return { expr: `r."${col.column_name}"`, kind: kindOfColumn(col.data_type) };
  };
}

@Injectable()
export class RlsSyncService {
  constructor(private readonly dbs: DbService) {}

  /** Throws RuleCompileError if the predicate is not valid for the object. Used by the rules API before saving. */
  async validatePredicate(tenantId: string, objectId: string, predicate: RuleNode): Promise<void> {
    await this.inTenant(tenantId, async (tx) => {
      const ctx = await this.loadObject(tx, objectId);
      compilePredicate(predicate, ctx.resolver);
    });
  }

  /** Recompiles and applies the RLS function and policies for one object. Idempotent. */
  async syncObject(tenantId: string, objectId: string): Promise<{ active: boolean }> {
    return this.inTenant(tenantId, async (tx) => {
      const ctx = await this.loadObject(tx, objectId);
      const table = ctx.obj.storage === 'generic' ? 'custom_record' : ctx.obj.table_name;
      if (!table) throw new RuleCompileError('Object has no table');
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${table}))`);

      const ruleRows = await rows<{ role_id: string; predicate: RuleNode }>(tx, sql`select role_id, predicate from row_level_rule where object_id = ${objectId}`);
      const rules: RoleRule[] = ruleRows.map((r) => ({ roleId: r.role_id, predicate: r.predicate }));
      const pathRows = await rows<{ chain: PathHopConfig[] }>(tx, sql`select chain from access_path where object_id = ${objectId}`);
      const paths: PathHop[][] = [];
      for (const p of pathRows) paths.push(await this.resolveChain(tx, ctx.cols, p.chain));

      const hasOwner = ctx.cols.some((c) => c.column_name === 'owner_id');
      const out = compileObjectAccess({
        tenantId,
        objectId,
        table,
        objectColumnId: ctx.obj.storage === 'generic' ? objectId : undefined,
        isPrivate: ctx.obj.is_private,
        ownerExpr: hasOwner ? 'r.owner_id' : null,
        // Records written through the API store the creator as { id, name, source }; older rows and direct inserts use memberId.
        // `id` is a member id only for user actors, so it is cast only when it looks like a uuid.
        creatorExpr: `coalesce(nullif(r.created_by->>'memberId', '')::uuid, case when r.created_by->>'id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then (r.created_by->>'id')::uuid end)`,
        rules,
        paths,
        resolver: ctx.resolver,
      });

      const previous = await row<{ function_name: string; policy_names: string[]; table_name: string }>(
        tx,
        sql`select function_name, policy_names, table_name from rls_compiled where tenant_id = ${tenantId} and object_id = ${objectId}`,
      );
      if (previous) {
        for (const p of previous.policy_names) await tx.execute(sql.raw(`drop policy if exists "${p}" on "${previous.table_name}"`));
      }
      if (!out.active) {
        if (previous) {
          await tx.execute(sql.raw(`drop function if exists "${previous.function_name}"(${previous.table_name}, integer)`));
          await tx.execute(sql`delete from rls_compiled where tenant_id = ${tenantId} and object_id = ${objectId}`);
        }
        return { active: false };
      }
      await tx.execute(sql.raw(out.functionSql));
      for (const stmt of out.policySql) await tx.execute(sql.raw(stmt));
      await tx.execute(sql`insert into rls_compiled (tenant_id, object_id, table_name, function_name, policy_names)
        values (${tenantId}, ${objectId}, ${table}, ${out.functionName}, ${`{${out.policyNames.join(',')}}`}::text[])
        on conflict (tenant_id, object_id) do update set table_name = excluded.table_name, function_name = excluded.function_name,
          policy_names = excluded.policy_names, compiled_at = now()`);
      return { active: true };
    });
  }

  async syncTenant(tenantId: string): Promise<void> {
    const objs = await this.inTenant(tenantId, (tx) =>
      rows<{ id: string }>(tx, sql`select id from object_metadata where is_active and (is_private or id in (select object_id from row_level_rule) or id in (select object_id from access_path) or id in (select object_id from rls_compiled))`),
    );
    for (const o of objs) await this.syncObject(tenantId, o.id);
  }

  private async resolveChain(tx: Parameters<Parameters<DbService['ownerDb']['transaction']>[0]>[0], startCols: ColRow[], chain: PathHopConfig[]): Promise<PathHop[]> {
    const hops: PathHop[] = [];
    let cols = startCols;
    for (const hop of chain) {
      const col = cols.find((c) => c.column_name === snake(hop.fromField) || c.column_name === `${snake(hop.fromField)}_id`);
      if (!col || col.data_type !== 'uuid') throw new RuleCompileError(`Path field "${hop.fromField}" is not a relation column`);
      const target = await row<ObjectRow>(tx, sql`select id, api_name, storage, table_name, is_private from object_metadata where api_name = ${hop.toObject}`);
      if (!target) throw new RuleCompileError(`Unknown path object "${hop.toObject}"`);
      const toTable = target.storage === 'generic' ? 'custom_record' : target.table_name;
      if (!toTable) throw new RuleCompileError('Path target has no table');
      hops.push({ fromExpr: `r."${col.column_name}"`, toTable, toObjectId: target.storage === 'generic' ? target.id : undefined });
      cols = await rows<ColRow>(tx, sql`select column_name, data_type from information_schema.columns where table_schema = 'public' and table_name = ${toTable}`);
    }
    return hops;
  }

  private async loadObject(tx: Parameters<Parameters<DbService['ownerDb']['transaction']>[0]>[0], objectId: string) {
    const obj = await row<ObjectRow>(tx, sql`select id, api_name, storage, table_name, is_private from object_metadata where id = ${objectId}`);
    if (!obj) throw new RuleCompileError('Unknown object');
    const fields = await rows<FieldRow>(tx, sql`select api_name, type, is_custom from field_metadata where object_id = ${objectId} and is_active`);
    const table = obj.storage === 'generic' ? 'custom_record' : obj.table_name;
    const cols = await rows<ColRow>(tx, sql`select column_name, data_type from information_schema.columns where table_schema = 'public' and table_name = ${table ?? ''}`);
    return { obj, cols, resolver: buildResolver(obj, fields, cols) };
  }

  /** Owner connection scoped to one tenant. FORCE RLS applies to the owner too, so config reads are tenant-filtered. */
  private inTenant<T>(tenantId: string, fn: (tx: Parameters<Parameters<DbService['ownerDb']['transaction']>[0]>[0]) => Promise<T>): Promise<T> {
    return this.dbs.ownerDb.transaction(async (tx) => {
      await tx.execute(sql`select set_config('app.tenant_id', ${tenantId}, true), set_config('app.programme_ids', '*', true)`);
      return fn(tx);
    });
  }
}
