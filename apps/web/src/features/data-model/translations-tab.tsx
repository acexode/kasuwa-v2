'use client';

import { useMutation, useQuery } from '@tanstack/react-query';
import { clearTranslationCache } from '@/features/objects/translate-meta';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { Banner, Button, Card, Field, Input, Select, Skeleton, toast } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { LocalizedObjectsCard } from '@/features/w24d/data-model/localized-objects-card';
import { errText, useInvalidate, type AdminObject } from './admin-model';

export const TRANSLATION_LOCALES = ['fr', 'pcm', 'ha', 'yo', 'ig'] as const;

export type TranslationRow = { id: string; entityType: 'object' | 'field' | 'option'; entityId: string; key: string; source: string; group: string };
type Stored = { entityType: string; entityId: string; locale: string; key: string; value: string };

/** Everything translatable on an object: its labels, each field label and each select option (options keyed `<fieldId>:<value>`). */
export function translationRows(object: AdminObject): TranslationRow[] {
  const rows: TranslationRow[] = [
    { id: 'o:s', entityType: 'object', entityId: object.id, key: 'labelSingular', source: object.labelSingular, group: '' },
    { id: 'o:p', entityType: 'object', entityId: object.id, key: 'labelPlural', source: object.labelPlural, group: '' },
  ];
  for (const f of object.fields.filter((x) => x.isActive)) {
    rows.push({ id: `f:${f.id}`, entityType: 'field', entityId: f.id, key: 'label', source: f.label, group: f.label });
    for (const o of f.options ?? []) rows.push({ id: `op:${f.id}:${o.value}`, entityType: 'option', entityId: `${f.id}:${o.value}`, key: 'label', source: o.label, group: f.label });
  }
  return rows;
}

/** What to send: changed non-empty values are saved, cleared values that existed are deleted. */
export function translationChanges(rows: TranslationRow[], stored: Map<string, string>, edits: Record<string, string>): { put: { entityType: string; entityId: string; key: string; value: string }[]; remove: TranslationRow[] } {
  const put: { entityType: string; entityId: string; key: string; value: string }[] = [];
  const remove: TranslationRow[] = [];
  for (const r of rows) {
    if (!(r.id in edits)) continue;
    const next = edits[r.id]!.trim();
    const prev = stored.get(r.id);
    if (next === (prev ?? '')) continue;
    if (next) put.push({ entityType: r.entityType, entityId: r.entityId, key: r.key, value: next });
    else if (prev !== undefined) remove.push(r);
  }
  return { put, remove };
}

/** Translations of object, field and select-option labels per locale. */
export function TranslationsTab({ object }: { object: AdminObject }) {
  const t = useTranslations('dataModel.translate');
  const invalidate = useInvalidate();
  const [locale, setLocale] = useState<string>('fr');
  const [edits, setEdits] = useState<Record<string, string>>({});
  const rows = useMemo(() => translationRows(object), [object]);
  const key = qk(getTenant(), 'metadata', 'translations', locale);
  const stored = useQuery({ queryKey: key, queryFn: async () => (await api.get<{ data: Stored[] }>('/metadata/translations', { query: { locale } })).data });

  const storedMap = useMemo(() => {
    const byKey = new Map((stored.data ?? []).map((s) => [`${s.entityType}|${s.entityId}|${s.key}`, s.value]));
    return new Map(rows.flatMap((r) => { const v = byKey.get(`${r.entityType}|${r.entityId}|${r.key}`); return v === undefined ? [] : [[r.id, v] as const]; }));
  }, [stored.data, rows]);

  const { put, remove } = translationChanges(rows, storedMap, edits);
  const save = useMutation({
    mutationFn: async () => {
      if (put.length) await api.put('/metadata/translations', { locale, entries: put });
      for (const r of remove) await api.delete('/metadata/translations', { query: { locale, entityType: r.entityType, entityId: r.entityId, key: r.key } });
    },
    onSuccess: async () => { setEdits({}); clearTranslationCache(); await invalidate('metadata'); toast({ title: t('saved'), variant: 'success' }); },
  });

  const valueOf = (r: TranslationRow) => edits[r.id] ?? storedMap.get(r.id) ?? '';
  let lastGroup: string | null = null;

  return (
    <div className="flex flex-col gap-5">
    <Card className="flex flex-col gap-3">
      <p className="text-fg-muted">{t('hint')}</p>
      <Field label={t('locale')} className="w-56">
        {(id) => <Select id={id} value={locale} onValueChange={(l) => { setLocale(l); setEdits({}); }} options={TRANSLATION_LOCALES.map((l) => ({ value: l, label: t(`locales.${l}`) }))} />}
      </Field>
      {stored.isLoading ? <Skeleton className="h-24 w-full" /> : null}
      {save.error ? <Banner tone="danger">{errText(save.error)}</Banner> : null}
      <div className="flex flex-col gap-1.5">
        {rows.map((r) => {
          const heading = r.entityType === 'object' ? (lastGroup === null ? t('objectHeading') : null) : r.entityType === 'field' ? t('fieldHeading', { label: r.group }) : null;
          lastGroup = r.group;
          return (
            <div key={r.id}>
              {heading ? <h3 className="mt-2 text-sm font-semibold text-fg-muted">{heading}</h3> : null}
              <div className={`grid grid-cols-[minmax(8rem,1fr)_2fr] items-center gap-2 ${r.entityType === 'option' ? 'pl-4' : ''}`}>
                <span className="truncate text-sm" title={r.source}>{r.entityType === 'object' ? t(r.key === 'labelSingular' ? 'singular' : 'plural') : r.entityType === 'option' ? t('optionOf', { label: r.source }) : r.source}</span>
                <Input
                  aria-label={t('translationOf', { text: r.source })}
                  placeholder={r.source}
                  value={valueOf(r)}
                  onChange={(e) => setEdits((s) => ({ ...s, [r.id]: e.target.value }))}
                />
              </div>
            </div>
          );
        })}
      </div>
      <div><Button variant="primary" disabled={(!put.length && !remove.length) || save.isPending} onClick={() => save.mutate()}>{t('save')}</Button></div>
    </Card>
    <LocalizedObjectsCard locale={locale} language={t(`locales.${locale}`)} />
    </div>
  );
}
