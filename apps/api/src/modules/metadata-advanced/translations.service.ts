import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { rows, type Tx } from '../../core/db/db.service';
import type { ObjectMeta } from '../../core/metadata/metadata.types';

export const TRANSLATION_ENTITIES = ['object', 'field', 'option', 'view', 'layout'] as const;
export type TranslationEntity = (typeof TRANSLATION_ENTITIES)[number];
export type TranslationEntry = { entityType: TranslationEntity; entityId: string; key: string; value: string };

type Row = { entity_type: TranslationEntity; entity_id: string; locale: string; key: string; value: string };

/** `fr-CA` falls back to `fr`. */
export const localeChain = (locale: string): string[] => {
  const l = locale.trim();
  const base = l.split('-')[0]!;
  return base && base !== l ? [l, base] : [l];
};

export class TranslationTable {
  private readonly map = new Map<string, string>();
  constructor(rowsIn: Row[], private readonly locale: string) {
    for (const r of rowsIn) this.map.set(`${r.locale}|${r.entity_type}|${r.entity_id}|${r.key}`, r.value);
  }

  /** Translated text for an entity key, or the fallback. */
  get(type: TranslationEntity, id: string, key: string, fallback: string): string;
  get(type: TranslationEntity, id: string, key: string, fallback?: undefined): string | undefined;
  get(type: TranslationEntity, id: string, key: string, fallback?: string): string | undefined {
    for (const l of localeChain(this.locale)) {
      const v = this.map.get(`${l}|${type}|${id}|${key}`);
      if (v !== undefined) return v;
    }
    return fallback;
  }
}

/** Option entities are keyed `<fieldId>:<optionValue>`. */
export const optionEntityId = (fieldId: string, value: string) => `${fieldId}:${value}`;

@Injectable()
export class TranslationsService {
  async list(tx: Tx, locale?: string): Promise<(TranslationEntry & { locale: string })[]> {
    const r = await rows<Row>(
      tx,
      sql`select entity_type, entity_id, locale, key, value from metadata_translation
          where (${locale ?? null}::text is null or locale = ${locale ?? null}) order by entity_type, entity_id, locale, key`,
    );
    return r.map((x) => ({ entityType: x.entity_type, entityId: x.entity_id, locale: x.locale, key: x.key, value: x.value }));
  }

  async put(tx: Tx, tenantId: string, locale: string, entries: TranslationEntry[]): Promise<number> {
    for (const e of entries) {
      await tx.execute(sql`insert into metadata_translation (tenant_id, entity_type, entity_id, locale, key, value)
        values (${tenantId}, ${e.entityType}, ${e.entityId}, ${locale}, ${e.key}, ${e.value})
        on conflict (tenant_id, entity_type, entity_id, locale, key) do update set value = excluded.value, updated_at = now()`);
    }
    return entries.length;
  }

  async remove(tx: Tx, locale: string, entityType: TranslationEntity, entityId: string, key?: string): Promise<void> {
    await tx.execute(sql`delete from metadata_translation where locale = ${locale} and entity_type = ${entityType} and entity_id = ${entityId}
      and (${key ?? null}::text is null or key = ${key ?? null})`);
  }

  async table(tx: Tx, locale: string): Promise<TranslationTable> {
    const chain = localeChain(locale);
    const r = await rows<Row>(
      tx,
      sql`select entity_type, entity_id, locale, key, value from metadata_translation where locale = any(${`{${chain.map((c) => `"${c}"`).join(',')}}`}::text[])`,
    );
    return new TranslationTable(r, locale);
  }

  /** Applies per-locale overrides to object, field and option labels. Untranslated text is left as is. */
  localize(objects: ObjectMeta[], t: TranslationTable): ObjectMeta[] {
    return objects.map((o) => ({
      ...o,
      labelSingular: t.get('object', o.id, 'labelSingular', o.labelSingular),
      labelPlural: t.get('object', o.id, 'labelPlural', o.labelPlural),
      description: t.get('object', o.id, 'description') ?? o.description,
      fields: o.fields.map((f) => ({
        ...f,
        label: t.get('field', f.id, 'label', f.label),
        description: t.get('field', f.id, 'description') ?? f.description,
        options: f.options ? f.options.map((op) => ({ ...op, label: t.get('option', optionEntityId(f.id, op.value), 'label', op.label) })) : f.options,
      })),
    }));
  }
}
