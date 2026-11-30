import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { row, rows, type Tx } from '../../core/db/db.service';
import { badRequest, conflict, notFound, unprocessable } from '../../core/http/problem';
import type { RecordWriteHook } from '../../core/records/write-hooks';
import type { ObjectDef } from './object-def';

export type RecordType = {
  id: string; objectId: string; apiName: string; label: string; description: string | null;
  isDefault: boolean; isActive: boolean; picklistValues: Record<string, string[]>;
};
export type RecordTypeInput = {
  apiName: string; label: string; description?: string | null; isDefault?: boolean; isActive?: boolean;
  picklistValues?: Record<string, string[]>;
};

/** Name of the TEXT field that holds a record's type (created by `enable`). */
export const RECORD_TYPE_FIELD = 'recordType';

type Row = { id: string; object_id: string; api_name: string; label: string; description: string | null; is_default: boolean; is_active: boolean; picklist_values: Record<string, string[]> };
const toType = (r: Row): RecordType => ({
  id: r.id, objectId: r.object_id, apiName: r.api_name, label: r.label, description: r.description,
  isDefault: r.is_default, isActive: r.is_active, picklistValues: r.picklist_values ?? {},
});

/** Which values of each restricted select field `type` allows; null/absent field = unrestricted. */
export function disallowedValues(
  picklist: Record<string, string[]>, record: Record<string, unknown>,
): { field: string; value: string }[] {
  const out: { field: string; value: string }[] = [];
  for (const [field, allowed] of Object.entries(picklist)) {
    const v = record[field];
    const vals = Array.isArray(v) ? v : v === null || v === undefined || v === '' ? [] : [v];
    for (const x of vals) if (!allowed.includes(String(x))) out.push({ field, value: String(x) });
  }
  return out;
}

@Injectable()
export class RecordTypesService {
  private assertPicklists(object: ObjectDef, picklist: Record<string, string[]>) {
    for (const [name, values] of Object.entries(picklist)) {
      const f = object.field(name);
      if (!f || (f.type !== 'SELECT' && f.type !== 'MULTI_SELECT')) {
        throw badRequest(`"${name}" is not a select field`, [{ field: `picklistValues.${name}`, message: 'Not a select field' }]);
      }
      const known = new Set((f.options ?? []).map((o) => o.value));
      const bad = values.filter((v) => !known.has(v));
      if (bad.length) throw badRequest(`Unknown option(s) for ${name}: ${bad.join(', ')}`, [{ field: `picklistValues.${name}`, message: 'Unknown option' }]);
    }
  }

  async list(tx: Tx, objectId: string): Promise<RecordType[]> {
    return (await rows<Row>(tx, sql`select * from record_type where object_id = ${objectId} order by is_default desc, label`)).map(toType);
  }

  async create(tx: Tx, tenantId: string, object: ObjectDef, input: RecordTypeInput): Promise<RecordType> {
    this.assertPicklists(object, input.picklistValues ?? {});
    if (await row(tx, sql`select 1 from record_type where object_id = ${object.id} and api_name = ${input.apiName}`)) {
      throw conflict(`Record type "${input.apiName}" already exists`, [{ field: 'apiName', message: 'Already in use' }]);
    }
    if (input.isDefault) await tx.execute(sql`update record_type set is_default = false where object_id = ${object.id}`);
    const r = await row<Row>(
      tx,
      sql`insert into record_type (tenant_id, object_id, api_name, label, description, is_default, is_active, picklist_values)
          values (${tenantId}, ${object.id}, ${input.apiName}, ${input.label}, ${input.description ?? null}, ${input.isDefault ?? false},
                  ${input.isActive ?? true}, ${JSON.stringify(input.picklistValues ?? {})}::jsonb) returning *`,
    );
    return toType(r!);
  }

  async update(tx: Tx, object: ObjectDef, id: string, patch: Partial<RecordTypeInput>): Promise<RecordType> {
    const cur = await row<Row>(tx, sql`select * from record_type where id = ${id} and object_id = ${object.id}`);
    if (!cur) throw notFound('Record type not found');
    if (patch.picklistValues) this.assertPicklists(object, patch.picklistValues);
    if (patch.isDefault) await tx.execute(sql`update record_type set is_default = false where object_id = ${object.id} and id <> ${id}`);
    const r = await row<Row>(
      tx,
      sql`update record_type set label = ${patch.label ?? cur.label}, description = ${patch.description === undefined ? cur.description : patch.description},
            is_default = ${patch.isDefault ?? cur.is_default}, is_active = ${patch.isActive ?? cur.is_active},
            picklist_values = ${JSON.stringify(patch.picklistValues ?? cur.picklist_values)}::jsonb, updated_at = now()
          where id = ${id} returning *`,
    );
    return toType(r!);
  }

  async remove(tx: Tx, object: ObjectDef, id: string): Promise<void> {
    await tx.execute(sql`delete from record_type where id = ${id} and object_id = ${object.id}`);
  }

  /** Picklist options a record of this type may choose, per select field (full option list when unrestricted). */
  picklistsFor(object: ObjectDef, type: RecordType): Record<string, { value: string; label: string }[]> {
    const out: Record<string, { value: string; label: string }[]> = {};
    for (const f of object.fields) {
      if ((f.type !== 'SELECT' && f.type !== 'MULTI_SELECT') || !f.isActive) continue;
      const allowed = type.picklistValues[f.apiName];
      out[f.apiName] = (f.options ?? []).filter((o) => !allowed || allowed.includes(o.value)).map((o) => ({ value: o.value, label: o.label }));
    }
    return out;
  }

  /** Write hook: a record carrying a `recordType` may only use picklist values its type allows. */
  asWriteHook(): RecordWriteHook {
    return {
      id: 'record-types',
      objects: '*',
      ops: ['create', 'update'],
      order: 60,
      run: async ({ tx, object, before, patch }) => {
        const after = { ...(before ?? {}), ...patch };
        const typeName = after[RECORD_TYPE_FIELD];
        if (typeof typeName !== 'string' || !typeName) return;
        const r = await row<{ picklist_values: Record<string, string[]>; is_active: boolean }>(
          tx,
          sql`select rt.picklist_values, rt.is_active from record_type rt join object_metadata o on o.id = rt.object_id
              where o.api_name = ${object} and rt.api_name = ${typeName}`,
        );
        if (!r) return; // object without record types, or a free-text value
        if (!r.is_active) throw unprocessable(`Record type "${typeName}" is inactive`, [{ field: RECORD_TYPE_FIELD, message: 'Inactive record type' }]);
        const bad = disallowedValues(r.picklist_values ?? {}, after).filter((b) => b.field in patch);
        if (bad.length) {
          throw unprocessable(
            `Not allowed for record type "${typeName}"`,
            bad.map((b) => ({ field: b.field, message: `"${b.value}" is not available for record type ${typeName}` })),
          );
        }
      },
    };
  }
}
