import { sql } from 'drizzle-orm';
import { row, type Tx } from '../../core/db/db.service';
import { bindSql, makeSink } from '../metadata-advanced/bind-sql';
import { snake } from '../metadata-advanced/field-sql';
import type { FieldDef, ObjectDef } from '../metadata-advanced/object-def';

const q = (id: string) => `"${id.replace(/"/g, '')}"`;
const relCol = (f: FieldDef) => `${snake(f.apiName)}_id`;
/** Derived or positional values are never copied by a merge. */
const copyable = (f: FieldDef) => f.isActive && f.type !== 'FORMULA' && f.type !== 'POSITION';

export type RawRecord = { id: string; programmeId: string | null; values: Record<string, unknown> };

const fromTable = (o: ObjectDef) => (o.storage === 'generic' ? 'custom_record' : q(o.tableName));

/** Reads one record as `{ fieldApiName: value }` (relations as the target id). Includes soft-deleted rows. */
export async function readRecord(tx: Tx, o: ObjectDef, id: string): Promise<RawRecord | undefined> {
  const objFilter = o.storage === 'generic' ? sql` and t.object_id = ${o.id}` : sql``;
  const r = await row<{ j: Record<string, unknown> }>(
    tx,
    sql`select to_jsonb(t) as j from ${sql.raw(fromTable(o))} t where t.id = ${id}${objFilter}`,
  );
  if (!r) return undefined;
  const j = r.j;
  const values: Record<string, unknown> = {};
  for (const f of o.fields) {
    if (o.storage === 'generic' || !f.isSystem) {
      const c = (o.storage === 'generic' ? j.data : j.custom) as Record<string, unknown> | undefined;
      values[f.apiName] = c?.[f.apiName] ?? null;
    } else {
      values[f.apiName] = j[f.type === 'RELATION' ? relCol(f) : snake(f.apiName)] ?? null;
    }
  }
  return { id, programmeId: (j.programme_id as string | null) ?? null, values };
}

/** Writes field values onto a record. System columns are coerced to their column type by Postgres. */
export async function writeFields(tx: Tx, o: ObjectDef, id: string, input: Record<string, unknown>): Promise<void> {
  const sys: Record<string, unknown> = {};
  const custom: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input)) {
    const f = o.field(k);
    if (!f || !copyable(f)) continue;
    if (o.storage === 'table' && f.isSystem) sys[f.type === 'RELATION' ? relCol(f) : snake(k)] = v;
    else custom[k] = v;
  }
  if (Object.keys(sys).length) {
    const { values, sink } = makeSink();
    const json = sink.param(JSON.stringify(sys));
    const sets = Object.keys(sys)
      .map((c) => `${q(c)} = (jsonb_populate_record(NULL::${q(o.tableName)}, ${json}::jsonb)).${q(c)}`)
      .join(', ');
    await tx.execute(bindSql(`UPDATE ${q(o.tableName)} SET ${sets}, updated_at = now() WHERE id = ${sink.param(id)}::uuid`, values));
  }
  if (Object.keys(custom).length) {
    const col = o.storage === 'generic' ? 'data' : 'custom';
    await tx.execute(
      sql`update ${sql.raw(fromTable(o))} set ${sql.raw(col)} = ${sql.raw(col)} || ${JSON.stringify(custom)}::jsonb, updated_at = now() where id = ${id}`,
    );
  }
}
