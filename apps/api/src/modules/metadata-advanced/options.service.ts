import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { row, rows, type Tx } from '../../core/db/db.service';
import { badRequest, conflict, notFound } from '../../core/http/problem';
import { bindSql, makeSink } from './bind-sql';
import { columnOf, jsonContainer, rowSource } from './field-sql';
import type { FieldDef, ObjectDef, ObjectDefs } from './object-def';

export type OptionInput = { value: string; label: string; color?: string; probability?: number };
type Option = { value: string; label: string; color?: string; position?: number; probability?: number };

const VALUE_RE = /^[A-Za-z0-9_][A-Za-z0-9_ .-]{0,99}$/;

@Injectable()
export class OptionsService {
  private locate(defs: ObjectDefs, fieldId: string): { object: ObjectDef; field: FieldDef } {
    for (const object of defs.byId.values()) {
      const field = object.fields.find((f) => f.id === fieldId);
      if (field) {
        if (field.type !== 'SELECT' && field.type !== 'MULTI_SELECT') throw badRequest('Field is not a SELECT or MULTI_SELECT field');
        return { object, field };
      }
    }
    throw notFound('Field not found');
  }

  private async save(tx: Tx, field: FieldDef, options: Option[]): Promise<Option[]> {
    const ordered = options.map((o, i) => ({ ...o, position: i + 1 }));
    await tx.execute(sql`update field_metadata set options = ${JSON.stringify(ordered)}::jsonb, updated_at = now() where id = ${field.id}`);
    return ordered;
  }

  private current(field: FieldDef): Option[] {
    return [...(field.options ?? [])].sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
  }

  /** Records in which `value` is currently selected. */
  async usage(tx: Tx, defs: ObjectDefs, fieldId: string, value: string): Promise<number> {
    const { object, field } = this.locate(defs, fieldId);
    const { values, sink } = makeSink();
    const src = rowSource(object);
    const where = src.where('t', sink);
    const test = !field.isCustom
      ? `t.${columnOf(field)} = ${sink.param(value)}`
      : field.type === 'SELECT'
        ? `${jsonContainer(object, 't')}->>'${field.apiName}' = ${sink.param(value)}`
        : `${jsonContainer(object, 't')}->'${field.apiName}' ? ${sink.param(value)}`;
    const r = await row<{ n: string }>(tx, bindSql(`SELECT count(*)::text AS n FROM ${src.from} t WHERE ${where} AND ${test}`, values));
    return Number(r?.n ?? 0);
  }

  /** Rewrites stored values `from` -> `to` (null clears / removes). Soft-deleted records are included. */
  private async remap(tx: Tx, object: ObjectDef, field: FieldDef, from: string, to: string | null): Promise<number> {
    const { values, sink } = makeSink();
    const tbl = object.storage === 'generic' ? 'custom_record' : `"${object.tableName}"`;
    const objFilter = object.storage === 'generic' ? ` AND object_id = ${sink.param(object.id)}::uuid` : '';
    let text: string;
    if (!field.isCustom) {
      text = `UPDATE ${tbl} SET ${columnOf(field)} = ${sink.param(to)}::text WHERE ${columnOf(field)} = ${sink.param(from)}${objFilter}`;
    } else {
      const c = object.storage === 'generic' ? 'data' : 'custom';
      const k = field.apiName;
      if (field.type === 'SELECT') {
        text = `UPDATE ${tbl} SET ${c} = jsonb_set(${c}, '{${k}}', coalesce(to_jsonb(${sink.param(to)}::text), 'null'::jsonb))
                WHERE ${c}->>'${k}' = ${sink.param(from)}${objFilter}`;
      } else {
        text = `UPDATE ${tbl} SET ${c} = jsonb_set(${c}, '{${k}}', (
                  SELECT coalesce(jsonb_agg(v), '[]'::jsonb) FROM (
                    SELECT DISTINCT CASE WHEN e = ${sink.param(from)} THEN ${sink.param(to)}::text ELSE e END AS v
                    FROM jsonb_array_elements_text(${c}->'${k}') e) s WHERE v IS NOT NULL))
                WHERE ${c}->'${k}' ? ${sink.param(from)}${objFilter}`;
      }
    }
    const res = await tx.execute(bindSql(text, values));
    return res.rowCount ?? 0;
  }

  /** Record types list allowed values per select field; keep them in step with renames and deletes. */
  private async syncRecordTypes(tx: Tx, object: ObjectDef, field: FieldDef, from: string, to: string | null) {
    const types = await rows<{ id: string; picklist_values: Record<string, string[]> }>(
      tx,
      sql`select id, picklist_values from record_type where object_id = ${object.id}`,
    );
    for (const t of types) {
      const list = t.picklist_values?.[field.apiName];
      if (!list?.includes(from)) continue;
      const next = [...new Set(list.map((v) => (v === from ? to : v)).filter((v): v is string => v !== null))];
      await tx.execute(sql`update record_type set picklist_values = ${JSON.stringify({ ...t.picklist_values, [field.apiName]: next })}::jsonb, updated_at = now() where id = ${t.id}`);
    }
  }

  async add(tx: Tx, defs: ObjectDefs, fieldId: string, input: OptionInput): Promise<Option[]> {
    const { field } = this.locate(defs, fieldId);
    if (!VALUE_RE.test(input.value)) throw badRequest('Invalid option value', [{ field: 'value', message: 'Letters, digits, underscore, space, dot or dash' }]);
    const cur = this.current(field);
    if (cur.some((o) => o.value === input.value)) throw conflict(`Option "${input.value}" already exists`, [{ field: 'value', message: 'Already in use' }]);
    return this.save(tx, field, [...cur, input]);
  }

  async update(
    tx: Tx, defs: ObjectDefs, fieldId: string, value: string,
    patch: { label?: string; color?: string; probability?: number; newValue?: string },
  ): Promise<{ options: Option[]; remapped: number }> {
    const { object, field } = this.locate(defs, fieldId);
    const cur = this.current(field);
    const opt = cur.find((o) => o.value === value);
    if (!opt) throw notFound(`Option "${value}" not found`);
    let remapped = 0;
    const next = { ...opt };
    if (patch.label !== undefined) next.label = patch.label;
    if (patch.color !== undefined) next.color = patch.color;
    if (patch.probability !== undefined) next.probability = patch.probability;
    if (patch.newValue !== undefined && patch.newValue !== value) {
      if (!VALUE_RE.test(patch.newValue)) throw badRequest('Invalid option value', [{ field: 'newValue', message: 'Invalid' }]);
      if (cur.some((o) => o.value === patch.newValue)) throw conflict(`Option "${patch.newValue}" already exists`);
      next.value = patch.newValue;
      remapped = await this.remap(tx, object, field, value, patch.newValue);
      await this.syncRecordTypes(tx, object, field, value, patch.newValue);
      await tx.execute(sql`update field_metadata set default_value = to_jsonb(${patch.newValue}::text) where id = ${field.id} and default_value = to_jsonb(${value}::text)`);
    }
    const options = await this.save(tx, field, cur.map((o) => (o.value === value ? next : o)));
    return { options, remapped };
  }

  async reorder(tx: Tx, defs: ObjectDefs, fieldId: string, values: string[]): Promise<Option[]> {
    const { field } = this.locate(defs, fieldId);
    const cur = this.current(field);
    if (values.length !== cur.length || new Set(values).size !== values.length || !cur.every((o) => values.includes(o.value))) {
      throw badRequest('values must list every option exactly once', [{ field: 'values', message: 'Must be a permutation of the current options' }]);
    }
    return this.save(tx, field, values.map((v) => cur.find((o) => o.value === v)!));
  }

  /** Deletes an option; records that used it are remapped to `remapTo` (or cleared when the field is nullable). */
  async remove(tx: Tx, defs: ObjectDefs, fieldId: string, value: string, remapTo?: string): Promise<{ options: Option[]; remapped: number }> {
    const { object, field } = this.locate(defs, fieldId);
    const cur = this.current(field);
    if (!cur.some((o) => o.value === value)) throw notFound(`Option "${value}" not found`);
    if (cur.length === 1) throw conflict('A field needs at least one option');
    if (remapTo !== undefined && (remapTo === value || !cur.some((o) => o.value === remapTo))) {
      throw badRequest('remapTo must be another existing option', [{ field: 'remapTo', message: 'Unknown option' }]);
    }
    const inUse = await this.usage(tx, defs, fieldId, value);
    if (inUse > 0 && remapTo === undefined && !field.isNullable) {
      throw conflict(`${inUse} record(s) use "${value}"; choose an option to remap them to`, [{ field: 'remapTo', message: 'Required' }]);
    }
    const remapped = inUse > 0 || remapTo !== undefined ? await this.remap(tx, object, field, value, remapTo ?? null) : 0;
    await this.syncRecordTypes(tx, object, field, value, remapTo ?? null);
    const options = await this.save(tx, field, cur.filter((o) => o.value !== value));
    return { options, remapped };
  }
}
