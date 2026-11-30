import { api, getTenant } from '@/lib/api';
import { DEFAULT_LOCALE, LOCALE_COOKIE } from '@/i18n/config';
import type { FieldMetadata, ObjectMetadata } from '@/lib/contracts';

/** One saved translation (Settings > Data > Translations). */
export type TranslationRow = { entityType: string; entityId: string; key: string; value: string };

/** The language the app is showing, from the locale cookie. */
export function currentLocale(): string {
  if (typeof document === 'undefined') return DEFAULT_LOCALE;
  const m = new RegExp(`(?:^|; )${LOCALE_COOKIE}=([^;]+)`).exec(document.cookie);
  return m?.[1] ?? DEFAULT_LOCALE;
}

const cache = new Map<string, { at: number; rows: Promise<TranslationRow[]> }>();

/**
 * The workspace's translations of object, field and option labels for this language (`fr-CA` also reads `fr`). Nothing is requested for
 * the base language, and a failed request just means labels stay as written.
 */
export function loadTranslations(locale: string = currentLocale()): Promise<TranslationRow[]> {
  if (locale === DEFAULT_LOCALE) return Promise.resolve([]);
  const key = `${getTenant() ?? ''}|${locale}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 60_000) return hit.rows;
  const base = locale.split('-')[0]!;
  const langs = base !== locale ? [base, locale] : [locale];
  // The base language first so the exact one wins when both exist.
  const rows = Promise.all(langs.map((l) => api.get<{ data: TranslationRow[] }>('/metadata/translations', { query: { locale: l } }).then((r) => r.data, () => [] as TranslationRow[]))).then((x) => x.flat());
  cache.set(key, { at: Date.now(), rows });
  return rows;
}

export const clearTranslationCache = () => cache.clear();

type Obj = Pick<ObjectMetadata, 'id' | 'labelSingular' | 'labelPlural'> & { description?: string | null; fields?: (FieldMetadata & { options?: { value: string; label: string }[] | null })[] };

/** Swaps in the translated labels. Anything without a translation keeps its own text. */
export function localizeObjects<T extends Obj>(objects: T[], rows: TranslationRow[]): T[] {
  if (rows.length === 0) return objects;
  const t = new Map(rows.map((r) => [`${r.entityType}|${r.entityId}|${r.key}`, r.value]));
  const get = (type: string, id: string, key: string, fallback: string): string => t.get(`${type}|${id}|${key}`) || fallback;
  return objects.map((o) => ({
    ...o,
    labelSingular: get('object', o.id, 'labelSingular', o.labelSingular),
    labelPlural: get('object', o.id, 'labelPlural', o.labelPlural),
    ...(o.fields ? {
      fields: o.fields.map((f) => ({
        ...f,
        label: get('field', f.id, 'label', f.label),
        ...(f.options ? { options: f.options.map((op) => ({ ...op, label: get('option', `${f.id}:${op.value}`, 'label', op.label) })) } : {}),
      })),
    } : {}),
  }));
}
