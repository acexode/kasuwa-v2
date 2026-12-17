'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { Banner, Button, ChevronRightIcon, Dialog, MapFoldIcon, PlusIcon, Skeleton, cn } from '@kasuwa/ui';
import { ApiError, api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';
import { BodyRow, FilterChip, HeadRow, Pill, SearchBox, Seg, StatCards, Surface, relBtn, relPrimary } from '@/features/relay/relay-ui';
import { SettingsPage } from '@/features/settings/chrome';
import { Labelled, YouInput } from '@/features/settings/you-ui';
import { useMyProfile } from '@/features/settings/profile/use-profile';
import type { AdminObject } from './admin-model';
import { FOLDED_AREAS, OPEN_AREAS, ObjectTile, areaOf, fmt, objectCounts, useObjectStats, type Area } from './data-ui';

export type { AdminObject } from './admin-model';

export const useAdminObjects = () =>
  useQuery({
    queryKey: qk(getTenant(), 'metadata', 'admin-objects'),
    queryFn: async () => (await api.get<{ data: AdminObject[] }>('/metadata/objects', { query: { includeInactive: 'true' } })).data,
  });

const COLS = 'minmax(0,1.4fr) 112px 96px 96px 128px 40px';

/** The numbers in the cards above the list. Pure, so the arithmetic is tested. */
// lower camel case, letters and digits only
const API_NAME_OK = /^[a-z][A-Za-z0-9]{1,39}$/;

export function modelFigures(objects: AdminObject[], stats: Record<string, number | null> | undefined) {
  const active = objects.filter((o) => o.isActive);
  const customFields = active.flatMap((o) => o.fields.filter((f) => f.isActive && f.isCustom).map(() => o.id));
  const unused = active.filter((o) => o.isCustom && stats?.[o.id] === 0);
  const inactiveFields = active.reduce((n, o) => n + o.fields.filter((f) => !f.isActive && f.isCustom).length, 0);
  const records = active.map((o) => ({ o, n: stats?.[o.id] ?? 0 })).sort((a, b) => b.n - a.n);
  return {
    objects: active.length,
    custom: active.filter((o) => o.isCustom).length,
    customFields: customFields.length,
    customFieldObjects: new Set(customFields).size,
    records: records.reduce((n, r) => n + r.n, 0),
    largest: records.filter((r) => r.n > 0).slice(0, 2).map((r) => r.o.labelPlural),
    unused: unused.length,
    inactiveFields,
  };
}

/** True when the query is in the object's label, API name, or any of its fields. */
export const objectMatches = (o: AdminObject, q: string) => {
  const s = q.trim().toLowerCase();
  if (!s) return true;
  return `${o.labelPlural} ${o.labelSingular} ${o.apiName}`.toLowerCase().includes(s) || o.fields.some((f) => `${f.label} ${f.apiName}`.toLowerCase().includes(s));
};

function NewObjectDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useTranslations('dataSettings.model');
  const dm = useTranslations('dataModel');
  const qc = useQueryClient();
  const router = useRouter();
  const { tenant } = useParams<{ tenant: string }>();
  const [form, setForm] = useState({ apiName: '', labelSingular: '', labelPlural: '' });
  const create = useMutation({
    mutationFn: async () => (await api.post<{ data: { id: string } }>('/metadata/objects', form)).data,
    onSuccess: (o) => {
      setForm({ apiName: '', labelSingular: '', labelPlural: '' });
      void qc.invalidateQueries({ queryKey: qk(getTenant(), 'metadata') });
      notify.success(dm('saved'));
      onClose();
      router.push(`/${tenant}/settings/data-model/${o.id}`);
    },
  });
  const err = create.error instanceof ApiError ? create.error : null;
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={dm('newObject')}
      description={t('newObjectHint')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{dm('cancel')}</Button>
          <Button variant="primary" loading={create.isPending} disabled={!API_NAME_OK.test(form.apiName) || !form.labelSingular || !form.labelPlural} onClick={() => create.mutate()}>{dm('create')}</Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {err && !err.fieldErrors ? <Banner tone="danger">{err.detail ?? err.title}</Banner> : null}
        <Labelled label={dm('labelSingular')}>{(id) => <YouInput id={id} value={form.labelSingular} onChange={(e) => setForm({ ...form, labelSingular: e.target.value })} />}</Labelled>
        <Labelled label={dm('labelPlural')}>{(id) => <YouInput id={id} value={form.labelPlural} onChange={(e) => setForm({ ...form, labelPlural: e.target.value })} />}</Labelled>
        <Labelled label={dm('apiName')} hint={t('apiNameHint')} error={err?.fieldErrors?.apiName ?? (form.apiName && !API_NAME_OK.test(form.apiName) ? t('apiNameInvalid') : undefined)}>{(id) => <YouInput id={id} className="font-mono" value={form.apiName} onChange={(e) => setForm({ ...form, apiName: e.target.value })} />}</Labelled>
      </div>
    </Dialog>
  );
}

function ObjectRow({ o, records, tenant, unused }: { o: AdminObject; records: number | null; tenant: string; unused: boolean }) {
  const t = useTranslations('dataSettings.model');
  const locale = useLocale();
  const c = objectCounts(o);
  const dash = <span className="text-text-disabled">—</span>;
  return (
    <BodyRow cols={COLS} min={60} className={cn('relative hover:bg-surface-sunken', !o.isActive && 'opacity-70')}>
      <span className="flex min-w-0 items-center gap-3">
        <ObjectTile object={o} />
        <span className="flex min-w-0 flex-col">
          <span className="truncate text-[14px] font-semibold">
            <Link href={`/${tenant}/settings/data-model/${o.id}`} className="text-ink no-underline after:absolute after:inset-0 after:content-['']">{o.labelPlural}</Link>
          </span>
          <span className="truncate font-mono text-[12px] text-slate">{o.apiName}</span>
        </span>
      </span>
      <span className="text-right tabular-nums">{records === null ? dash : fmt(records, locale)}</span>
      <span className="text-right tabular-nums">{fmt(c.fields, locale)}</span>
      <span className="text-right tabular-nums">{c.custom ? fmt(c.custom, locale) : dash}</span>
      <span className="pl-6">
        {!o.isActive ? <Pill tone="critical">{t('inactive')}</Pill> : unused ? <Pill tone="champagne">{t('unused')}</Pill> : <Pill tone={o.isCustom ? 'jade' : 'neutral'}>{o.isCustom ? t('custom') : t('standard')}</Pill>}
      </span>
      <span aria-hidden className="flex size-8 items-center justify-center text-slate-strong"><ChevronRightIcon size={16} /></span>
    </BodyRow>
  );
}

/** Settings > Data model: every object with its record, field and custom-field counts, grouped by area. */
export function ObjectsAdminPage() {
  const t = useTranslations('dataSettings.model');
  const dm = useTranslations('dataModel');
  const locale = useLocale();
  const { tenant } = useParams<{ tenant: string }>();
  const objects = useAdminObjects();
  const stats = useObjectStats();
  const profile = useMyProfile();
  const canEdit = profile.data?.permissionFlags.includes('DATA_MODEL') ?? false;
  const [search, setSearch] = useState('');
  const [area, setArea] = useState('');
  const [kind, setKind] = useState('');
  const [inactive, setInactive] = useState('');
  const [view, setView] = useState<'area' | 'az'>('area');
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [creating, setCreating] = useState(false);

  const all = objects.data ?? [];
  const fig = useMemo(() => modelFigures(all, stats.data), [all, stats.data]);
  const searching = search.trim().length > 0;
  const shown = all.filter((o) => (inactive ? true : o.isActive) && (!kind || (kind === 'custom') === o.isCustom) && (!area || areaOf(o) === area) && objectMatches(o, search));
  const byArea = (a: Area) => shown.filter((o) => areaOf(o) === a).sort((x, y) => x.labelPlural.localeCompare(y.labelPlural, locale));
  const row = (o: AdminObject) => <ObjectRow key={o.id} o={o} tenant={tenant} records={stats.data?.[o.id] ?? null} unused={o.isCustom && stats.data?.[o.id] === 0} />;
  const areaLabel = (a: Area) => t(`areas.${a}`);

  const watch = fig.unused + fig.inactiveFields;
  const stat = [
    { key: 'objects', label: t('stats.objects'), value: fmt(fig.objects, locale), sub: t('stats.objectsSub', { standard: fig.objects - fig.custom, custom: fig.custom }) },
    { key: 'fields', label: t('stats.fields'), value: fmt(fig.customFields, locale), sub: t('stats.fieldsSub', { n: fig.customFieldObjects }) },
    { key: 'records', label: t('stats.records'), value: fmt(fig.records, locale), sub: fig.largest.length === 2 ? t('stats.recordsSub', { a: fig.largest[0]!, b: fig.largest[1]! }) : fig.largest[0] ? t('stats.recordsOne', { a: fig.largest[0] }) : t('stats.recordsNone') },
    { key: 'look', label: t('stats.look'), value: watch, attention: watch > 0, sub: watch > 0 ? t('stats.lookSub', { unused: fig.unused, inactive: fig.inactiveFields }) : t('stats.lookNone') },
  ];

  return (
    <SettingsPage
      wide
      title={t('title')}
      description={t('description')}
      actions={
        <>
          <Link href={`/${tenant}/settings/data-model/overview`} className={relBtn}><MapFoldIcon size={16} />{t('diagram')}</Link>
          {canEdit ? <button type="button" className={relPrimary} onClick={() => setCreating(true)}><PlusIcon size={16} />{dm('newObject')}</button> : null}
        </>
      }
    >
      {objects.error ? <Banner tone="danger">{dm('loadError')}</Banner> : null}
      <StatCards items={stat} />
      <div className="flex flex-wrap items-center gap-2">
        <SearchBox value={search} onChange={setSearch} placeholder={t('search')} />
        <FilterChip label={t('filters.area')} idle={t('filters.all')} value={area} onChange={setArea} options={([...OPEN_AREAS, ...FOLDED_AREAS] as Area[]).map((a) => ({ value: a, label: areaLabel(a) }))} anyLabel={t('filters.all')} prefix={false} />
        <FilterChip label={t('filters.kind')} idle={t('filters.anyKind')} value={kind} onChange={setKind} options={[{ value: 'standard', label: t('filters.standardOnly') }, { value: 'custom', label: t('filters.customOnly') }]} anyLabel={t('filters.anyKind')} prefix={false} />
        <FilterChip label={t('filters.inactive')} idle={t('filters.hideInactive')} value={inactive} onChange={setInactive} options={[{ value: 'show', label: t('filters.showInactive') }]} anyLabel={t('filters.hideInactive')} prefix={false} />
        <span className="flex-1" />
        <Seg label={t('view')} value={view} onChange={setView} options={[{ value: 'area', label: t('byArea') }, { value: 'az', label: t('az') }]} />
      </div>
      {objects.isLoading ? <Skeleton className="h-64 w-full" /> : (
        <Surface>
          <div role="table" aria-label={t('title')}>
            <HeadRow cols={COLS}>
              <span>{t('cols.object')}</span><span className="text-right">{t('cols.records')}</span><span className="text-right">{t('cols.fields')}</span><span className="text-right">{t('cols.custom')}</span><span className="pl-6">{t('cols.type')}</span><span />
            </HeadRow>
            {view === 'az'
              ? [...shown].sort((a, b) => a.labelPlural.localeCompare(b.labelPlural, locale)).map(row)
              : (<>
                {OPEN_AREAS.map((a) => {
                  const list = byArea(a);
                  if (!list.length) return null;
                  return (
                    <div key={a} role="rowgroup">
                      <div className="border-t border-divider bg-surface-sunken px-5 py-3 text-[12px] font-semibold tracking-[0.06em] text-slate uppercase">{areaLabel(a)} · {list.length}</div>
                      {list.map(row)}
                    </div>
                  );
                })}
                {FOLDED_AREAS.map((a) => {
                  const list = byArea(a);
                  if (!list.length) return null;
                  const on = searching || open[a] === true;
                  const names = list.slice(0, 4).map((o) => o.labelPlural);
                  const more = list.length - names.length;
                  return (
                    <div key={a} role="rowgroup">
                      <button type="button" aria-expanded={on} onClick={() => setOpen({ ...open, [a]: !on })} className="flex w-full items-center gap-3 border-t border-divider px-5 py-4 text-left text-[14px] hover:bg-surface-sunken">
                        <ChevronRightIcon size={14} className={cn('flex-none text-slate-strong transition-transform', on && 'rotate-90')} />
                        <span className="font-semibold">{areaLabel(a)}</span>
                        <span className="min-w-0 flex-1 truncate text-[13px] text-slate">{more > 0 ? t('summaryMore', { names: names.join(', '), n: more }) : names.join(', ')}</span>
                        <span className="text-[13px] text-slate tabular-nums">{t('objectsCount', { n: list.length })}</span>
                      </button>
                      {on ? list.map(row) : null}
                    </div>
                  );
                })}
              </>)}
            {!shown.length ? <p className="m-0 px-5 py-8 text-center text-[13px] text-slate">{t('none')}</p> : null}
          </div>
        </Surface>
      )}
      <NewObjectDialog open={creating} onClose={() => setCreating(false)} />
    </SettingsPage>
  );
}
