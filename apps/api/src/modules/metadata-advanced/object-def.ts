import { memoInBulk } from '../../core/records/bulk-memo';
import { sql } from 'drizzle-orm';
import type { FieldType } from '@kasuwa/shared';
import { rows, type Tx } from '../../core/db/db.service';

export type FieldDef = {
  id: string;
  apiName: string;
  label: string;
  type: FieldType;
  isSystem: boolean;
  isCustom: boolean;
  isActive: boolean;
  isNullable: boolean;
  isUnique: boolean;
  settings: Record<string, unknown>;
  options: { value: string; label: string; color?: string; position?: number }[] | null;
  relation: { targetObject?: string; [k: string]: unknown } | null;
  position: number;
};

export type ObjectDef = {
  id: string;
  apiName: string;
  tableName: string;
  storage: 'table' | 'generic';
  labelIdentifierField: string | null;
  duplicateCriteria: string[][];
  programmeScoped: boolean;
  fields: FieldDef[];
  field(apiName: string): FieldDef | undefined;
};

export type ObjectDefs = {
  byApiName: Map<string, ObjectDef>;
  byId: Map<string, ObjectDef>;
};

type ObjRow = {
  id: string; api_name: string; table_name: string; storage: 'table' | 'generic'; label_identifier_field: string | null;
  duplicate_criteria: unknown; programme_scoped: boolean;
};
type FieldRow = {
  id: string; object_id: string; api_name: string; label: string; type: FieldType; is_system: boolean; is_custom: boolean; is_active: boolean;
  is_nullable: boolean; is_unique: boolean; settings: Record<string, unknown>; options: FieldDef['options'];
  relation: FieldDef['relation']; position: number;
};

const DEFS_CACHE_MAX = 200;
// Keyed by tenant; `stamp` is the metadata_epoch row's epoch plus the xmin of its writer, so a rolled-back edit can never be mistaken for a committed one.
const defsCache = new Map<string, { stamp: string; defs: Promise<ObjectDefs> }>();

/** Reads all (active and inactive) objects and fields of the current tenant; re-reads only after a metadata edit. */
export function loadObjectDefs(tx: Tx): Promise<ObjectDefs> {
  return memoInBulk('objectDefs', async () => {
    const [v] = await rows<{ tenant: string | null; stamp: string | null }>(
      tx,
      sql`select kasuwa_current_tenant()::text as tenant, (select epoch::text || ':' || xmin::text from metadata_epoch) as stamp`,
    );
    // No tenant context or no epoch row yet: nothing safe to key on, read directly.
    if (!v?.tenant || !v.stamp) return readObjectDefs(tx);
    const hit = defsCache.get(v.tenant);
    if (hit && hit.stamp === v.stamp) return hit.defs;
    const defs = readObjectDefs(tx);
    defsCache.delete(v.tenant);
    defsCache.set(v.tenant, { stamp: v.stamp, defs });
    if (defsCache.size > DEFS_CACHE_MAX) defsCache.delete(defsCache.keys().next().value as string);
    defs.catch(() => {
      if (defsCache.get(v.tenant!)?.defs === defs) defsCache.delete(v.tenant!);
    });
    return defs;
  });
}

async function readObjectDefs(tx: Tx): Promise<ObjectDefs> {
  const objs = await rows<ObjRow>(
    tx,
    sql`select id, api_name, table_name, storage, label_identifier_field, duplicate_criteria, programme_scoped from object_metadata where is_active`,
  );
  const fields = await rows<FieldRow>(
    tx,
    sql`select id, object_id, api_name, label, type, is_system, is_custom, is_active, is_nullable, is_unique, settings, options, relation, position
        from field_metadata order by position, api_name`,
  );
  const byApiName = new Map<string, ObjectDef>();
  const byId = new Map<string, ObjectDef>();
  for (const o of objs) {
    const fs: FieldDef[] = fields
      .filter((f) => f.object_id === o.id)
      .map((f) => ({
        id: f.id, apiName: f.api_name, label: f.label, type: f.type, isSystem: f.is_system, isCustom: f.is_custom, isActive: f.is_active,
        isNullable: f.is_nullable, isUnique: f.is_unique, settings: f.settings ?? {}, options: f.options,
        relation: f.relation, position: f.position,
      }));
    const byName = new Map(fs.map((f) => [f.apiName, f]));
    const crit = Array.isArray(o.duplicate_criteria) ? (o.duplicate_criteria as unknown[]) : [];
    const def: ObjectDef = {
      id: o.id, apiName: o.api_name, tableName: o.table_name, storage: o.storage,
      labelIdentifierField: o.label_identifier_field,
      duplicateCriteria: crit.filter((c): c is string[] => Array.isArray(c)),
      programmeScoped: o.programme_scoped, fields: fs, field: (n) => byName.get(n),
    };
    byApiName.set(o.api_name, def);
    byId.set(o.id, def);
  }
  return { byApiName, byId };
}
