'use client';

import { useMutation, useQueries, useQueryClient } from '@tanstack/react-query';
import { clearTranslationCache } from '@/features/objects/translate-meta';
import { useLocale, useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { AbTestsIcon, Banner, CheckIcon, DropdownMenu, PlusIcon, SparklesIcon, Skeleton, cn } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';
import { useAdminObjects } from '@/features/data-model/objects-admin-page';
import { TRANSLATION_LOCALES, translationChanges, translationRows, type TranslationRow } from '@/features/data-model/translations-tab';
import { useInvalidate, type AdminObject } from '@/features/data-model/admin-model';
import { FilterChip, HeadRow, Meter, Pill, SearchBox, Surface, relBtn, relPrimary } from '@/features/relay/relay-ui';
import { SaveBar, SettingsPage } from '../chrome';
import { fieldCls } from '../you-ui';

type Stored = { entityType: string; entityId: string; locale: string; key: string; value: string };
const COLS = '88px minmax(0,1fr) minmax(0,1.3fr) 112px';

const keyOf = (r: Pick<TranslationRow, 'entityType' | 'entityId' | 'key'>) => `${r.entityType}|${r.entityId}|${r.key}`;

/** Percent of rows that have a stored value, 0 when there is nothing to translate. */
export const coverage = (rows: TranslationRow[], stored: Set<string>): number => (rows.length ? Math.round((rows.filter((r) => stored.has(keyOf(r))).length / rows.length) * 100) : 0);

/** RFC-4180 CSV of the labels and what is translated so far, for a translator to fill in. */
export function translatorCsv(rows: { object: string; kind: string; english: string; translated: string }[]): string {
  const cell = (s: string) => `"${s.replace(/"/g, '""')}"`;
  return ['object,kind,english,translation', ...rows.map((r) => [r.object, r.kind, r.english, r.translated].map(cell).join(','))].join('\r\n');
}

/** Settings > Translations: object, field and option labels per language, with coverage per language and per object. */
export function TranslationsPage() {
  const t = useTranslations('dataSettings.translations');
  const lt = useTranslations('dataModel.translate');
  const locale = useLocale();
  const invalidate = useInvalidate();
  const qc = useQueryClient();
  const objects = useAdminObjects();
  const [locale2, setLocale2] = useState<string>('fr');
  const [added, setAdded] = useState<string[]>([]);
  const [pick, setPick] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [edits, setEdits] = useState<Record<string, Record<string, string>>>({});

  const list = useMemo(() => (objects.data ?? []).filter((o) => o.isActive).sort((a, b) => a.labelPlural.localeCompare(b.labelPlural, locale)), [objects.data, locale]);
  // System columns (id, created at...) are not shown to people, so they are not worth translating here.
  const rowsOf = useMemo(() => new Map(list.map((o) => [o.id, translationRows({ ...o, fields: o.fields.filter((f) => !f.isSystem) }).map((r) => ({ ...r, id: `${o.id}|${r.id}` }))])), [list]);
  const allRows = useMemo(() => [...rowsOf.values()].flat(), [rowsOf]);
  const stored = useQueries({
    queries: TRANSLATION_LOCALES.map((l) => ({ queryKey: qk(getTenant(), 'metadata', 'translations', l), queryFn: async () => (await api.get<{ data: Stored[] }>('/metadata/translations', { query: { locale: l } })).data })),
  });
  const storedBy = (l: string) => stored[TRANSLATION_LOCALES.indexOf(l as (typeof TRANSLATION_LOCALES)[number])]?.data;
  const keysBy = (l: string) => new Set((storedBy(l) ?? []).map((s) => `${s.entityType}|${s.entityId}|${s.key}`));
  const valueMap = (l: string) => new Map((storedBy(l) ?? []).map((s) => [`${s.entityType}|${s.entityId}|${s.key}`, s.value]));

  const started = TRANSLATION_LOCALES.filter((l) => l === 'fr' || (storedBy(l)?.length ?? 0) > 0 || added.includes(l));
  const notStarted = TRANSLATION_LOCALES.filter((l) => !started.includes(l));
  const cur = started.includes(locale2 as never) ? locale2 : 'fr';
  const object: AdminObject | undefined = list.find((o) => o.id === pick) ?? list[0];
  const objectRows = object ? rowsOf.get(object.id) ?? [] : [];

  const curStored = valueMap(cur);
  const storedByRowId = useMemo(() => new Map(allRows.flatMap((r) => { const v = curStored.get(keyOf(r)); return v === undefined ? [] : [[r.id, v] as const]; })), [allRows, curStored]);
  const myEdits = edits[cur] ?? {};
  const { put, remove } = translationChanges(allRows, storedByRowId, myEdits);
  const dirtyCount = put.length + remove.length;
  const valueOf = (r: TranslationRow) => myEdits[r.id] ?? storedByRowId.get(r.id) ?? '';
  const isTranslated = (r: TranslationRow) => valueOf(r).trim() !== '';
  const shown = objectRows.filter((r) => (!search.trim() || `${r.source} ${r.group}`.toLowerCase().includes(search.trim().toLowerCase())) && (!status || (status === 'missing') === !isTranslated(r)));
  const pct = (l: string, rows: TranslationRow[]) => coverage(rows, keysBy(l));
  const kindOf = (r: TranslationRow) => t(`kinds.${r.entityType}`);
  const english = (r: TranslationRow) => (r.entityType === 'option' ? `${r.group} · ${r.source}` : r.source);
  const langName = (l: string) => lt(`locales.${l}`);

  const save = useMutation({
    mutationFn: async () => {
      if (put.length) await api.put('/metadata/translations', { locale: cur, entries: put });
      for (const r of remove) await api.delete('/metadata/translations', { query: { locale: cur, entityType: r.entityType, entityId: r.entityId, key: r.key } });
    },
    onSuccess: async () => {
      setEdits((e) => ({ ...e, [cur]: {} }));
      clearTranslationCache();
      await qc.invalidateQueries({ queryKey: qk(getTenant(), 'metadata', 'translations') });
      await invalidate('metadata');
      notify.success(lt('saved'));
    },
    onError: (e) => notify.error(e),
  });

  // Missing labels of the object on screen, in batches the server accepts. Drafts only fill the boxes: the admin still reviews and saves.
  const missingRows = objectRows.filter((r) => !isTranslated(r)).slice(0, 150);
  const draftAi = useMutation({
    mutationFn: async () => (await api.post<{ data: Record<string, string> }>('/metadata/translations/draft', { locale: cur, items: missingRows.map((r) => ({ id: r.id, text: r.source })) })).data,
    onSuccess: (drafts) => {
      setEdits((e) => ({ ...e, [cur]: { ...(e[cur] ?? {}), ...drafts } }));
      notify.success(t('drafted', { n: Object.keys(drafts).length }));
    },
    onError: (e) => notify.error(e),
  });

  const exportCsv = () => {
    const rows = list.flatMap((o) => (rowsOf.get(o.id) ?? []).map((r) => ({ object: o.labelPlural, kind: kindOf(r), english: english(r), translated: storedByRowId.get(r.id) ?? '' })));
    const url = URL.createObjectURL(new Blob(['﻿' + translatorCsv(rows)], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `translations-${cur}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <SettingsPage
      wide title={t('title')} description={t('description')}
      actions={
        <>
          <button type="button" className={relBtn} onClick={exportCsv} disabled={!allRows.length}><AbTestsIcon size={16} />{t('export')}</button>
          <DropdownMenu
            trigger={<button type="button" className={relPrimary} disabled={!notStarted.length}><PlusIcon size={16} />{t('addLanguage')}</button>}
            items={notStarted.map((l) => ({ label: langName(l), onSelect: () => { setAdded([...added, l]); setLocale2(l); } }))}
          />
        </>
      }
    >
      {objects.error ? <Banner tone="danger">{t('loadError')}</Banner> : null}
      {objects.isLoading ? <Skeleton className="h-40 w-full" /> : (
        <>
          <div className="grid gap-4" style={{ gridTemplateColumns: `repeat(${Math.max(2, Math.min(4, started.length))}, minmax(0, 1fr))` }}>
            {started.map((l) => {
              const on = l === cur;
              const p = pct(l, allRows);
              return (
                <button key={l} type="button" aria-pressed={on} onClick={() => setLocale2(l)} className={cn('flex flex-col gap-2 rounded-card bg-surface px-5 py-4 text-left outline-none focus-visible:ring-2 focus-visible:ring-focus', on ? 'shadow-[inset_0_0_0_2px_var(--k-jade)]' : 'shadow-[0_0_0_1px_var(--k-ring)] hover:bg-surface-sunken')}>
                  <span className="flex items-baseline justify-between text-[14px] font-semibold"><span>{langName(l)}</span><span className="tabular-nums">{p}%</span></span>
                  <Meter pct={p} tone="bg-jade" height={12} />
                  <span className="text-[12px] text-slate tabular-nums">{t('labelsDone', { n: keysBy(l).size, total: allRows.length })}</span>
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-[220px_minmax(0,1fr)] items-start gap-5 max-lg:grid-cols-1">
            <div className="flex flex-col gap-2">
              <SearchBox value={search} onChange={setSearch} placeholder={t('searchLabels')} className="!w-full" />
              <ul className="m-0 flex max-h-[560px] list-none flex-col gap-0.5 overflow-auto p-0" aria-label={t('objects')}>
                {list.map((o) => {
                  const rows = rowsOf.get(o.id) ?? [];
                  const p = pct(cur, rows);
                  const on = o.id === object?.id;
                  return (
                    <li key={o.id}>
                      <button type="button" aria-current={on ? 'true' : undefined} onClick={() => setPick(o.id)} className={cn('flex h-9 w-full items-center justify-between gap-2 rounded-[8px] px-3 text-left text-[14px] outline-none focus-visible:ring-2 focus-visible:ring-focus', on ? 'bg-surface font-semibold shadow-[0_0_0_1px_var(--k-ring)]' : 'hover:bg-seg-track')}>
                        <span className="truncate">{o.labelPlural}</span>
                        <span className={cn('text-[13px] tabular-nums', p === 100 ? 'text-jade-text' : 'text-slate')}>{p === 100 ? <CheckIcon size={14} aria-label="100%" /> : `${p}%`}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>

            <div className="flex min-w-0 flex-col gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <FilterChip label={t('status')} idle={t('allLabels')} value={status} onChange={setStatus} options={[{ value: 'missing', label: t('missingOnly') }, { value: 'done', label: t('translatedOnly') }]} anyLabel={t('allLabels')} prefix={false} />
                <span className="flex-1" />
                <button type="button" disabled={!missingRows.length || draftAi.isPending} title={t('draftAiHint')} onClick={() => draftAi.mutate()} className={cn(relBtn, '!h-8 !rounded-[8px] !text-[13px]')}><SparklesIcon size={14} />{draftAi.isPending ? t('drafting') : t('draftAi')}</button>
              </div>
              <Surface>
                <div role="table" aria-label={t('title')}>
                  <HeadRow cols={COLS}><span>{t('cols.kind')}</span><span>{t('cols.english')}</span><span>{langName(cur)}</span><span>{t('cols.status')}</span></HeadRow>
                  {shown.map((r) => {
                    const done = isTranslated(r);
                    return (
                      <div key={r.id} role="row" style={{ gridTemplateColumns: COLS }} className="grid min-h-[53px] items-center gap-3 border-b border-divider px-4 py-1.5 text-[14px]">
                        <span className="text-[13px] text-slate">{kindOf(r)}</span>
                        <span className="min-w-0 truncate" title={english(r)}>{english(r)}</span>
                        <input
                          aria-label={lt('translationOf', { text: r.source })}
                          placeholder={t('keep', { text: r.source })}
                          value={valueOf(r)}
                          onChange={(e) => setEdits((s) => ({ ...s, [cur]: { ...(s[cur] ?? {}), [r.id]: e.target.value } }))}
                          className={cn(fieldCls, '!h-9', !done && 'shadow-[inset_0_0_0_1px_var(--k-champagne)]')}
                        />
                        <Pill tone={done ? 'jade' : 'champagne'}>{done ? t('translated') : t('missing')}</Pill>
                      </div>
                    );
                  })}
                  {!shown.length ? <p className="m-0 px-5 py-8 text-center text-[13px] text-slate">{t('none')}</p> : null}
                  <p className="m-0 px-4 py-3 text-[13px] text-slate tabular-nums">{t('shown', { shown: shown.length, total: objectRows.length })}</p>
                </div>
              </Surface>
            </div>
          </div>
        </>
      )}
      <SaveBar dirty={dirtyCount > 0} saving={save.isPending} summary={t('unsavedIn', { n: dirtyCount, language: langName(cur) })} onDiscard={() => setEdits((e) => ({ ...e, [cur]: {} }))} onSave={() => save.mutate()} />
    </SettingsPage>
  );
}
