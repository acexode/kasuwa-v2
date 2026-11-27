import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { row, type Tx } from '../../core/db/db.service';
import { bindSql, makeSink } from './bind-sql';
import { columnOf, jsonContainer } from './field-sql';
import type { FieldDef, ObjectDef } from './object-def';

/** `settings.autoNumber` of a TEXT field: a per-tenant, per-field sequence rendered as prefix + zero-padded number. */
export type AutoNumberConfig = { prefix?: string; padding?: number; start?: number };

export const autoNumberOf = (f: FieldDef): AutoNumberConfig | undefined => {
  const a = f.settings.autoNumber as AutoNumberConfig | undefined;
  return a && typeof a === 'object' ? a : undefined;
};

export function formatAutoNumber(cfg: AutoNumberConfig, n: number): string {
  const num = String(n + (cfg.start ?? 1) - 1).padStart(cfg.padding ?? 0, '0');
  return `${cfg.prefix ?? ''}${num}`;
}

@Injectable()
export class AutoNumberService {
  /** Assigns numbers to every AUTO_NUMBER field that is still empty on a new record. Idempotent. */
  async assign(tx: Tx, object: ObjectDef, recordId: string): Promise<Record<string, string>> {
    const out: Record<string, string> = {};
    for (const f of object.fields.filter((x) => x.isActive && autoNumberOf(x))) {
      const cfg = autoNumberOf(f)!;
      const tbl = object.storage === 'generic' ? 'custom_record' : `"${object.tableName}"`;
      const container = jsonContainer(object, 't').slice(2);
      const { values, sink } = makeSink();
      // The sequence is only consumed when the field is empty, so replays do not burn numbers.
      const empty = f.isCustom ? `coalesce(t.${container}->>'${f.apiName}', '') = ''` : `coalesce(t.${columnOf(f)}, '') = ''`;
      const hit = await row<{ id: string }>(tx, bindSql(`SELECT t.id FROM ${tbl} t WHERE t.id = ${sink.param(recordId)}::uuid AND ${empty} FOR UPDATE`, values));
      if (!hit) continue;
      const n = await row<{ n: string }>(tx, sql`select kasuwa_next_auto_number(${f.id}::uuid)::text as n`);
      const text = formatAutoNumber(cfg, Number(n!.n));
      const w = makeSink();
      const set = f.isCustom
        ? `${container} = jsonb_set(${container}, '{${f.apiName}}', to_jsonb(${w.sink.param(text)}::text))`
        : `${columnOf(f)} = ${w.sink.param(text)}::text`;
      await tx.execute(bindSql(`UPDATE ${tbl} SET ${set} WHERE id = ${w.sink.param(recordId)}::uuid`, w.values));
      out[f.apiName] = text;
    }
    return out;
  }
}
