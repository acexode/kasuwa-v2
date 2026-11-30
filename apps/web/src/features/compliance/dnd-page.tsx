'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { Banner, Button, Dialog, DownloadIcon, EmptyState, Field, PlusIcon, RetryIcon, ShieldIcon, Textarea, TrashIcon } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { BodyRow, FilterChip, HeadRow, Pill, SearchBox, StatCards, type StatItem } from '@/features/relay/relay-ui';
import { SettingsPage } from '@/features/settings/chrome';
import { jadeBtn, outlineBtn } from '@/features/settings/layouts-portals/lp-ui';
import { useConfirm } from '@/shell/confirm';
import type { ConsentSummary } from './consent-page';
import { dayMonth, RowMenu, TableFrame } from './cp-ui';
import { useData, useDo, usePaged } from './hooks';
import { prettyNumber } from '@/features/telephony/phone-format';

type Entry = { id: string; e164: string; source: string; reason: string | null; createdAt: string };
type ImportResult = { total: number; added: number; updated: number; invalid: { line: number; value: string }[] };

const COLS = '210px minmax(0,1fr) 200px 110px 40px';

/** "Today" for the current day, otherwise "27 Nov". */
export function sinceLabel(iso: string, locale: string, now = new Date()): { today: boolean; text: string } {
  const d = new Date(iso);
  if (d.toDateString() === now.toDateString()) return { today: true, text: '' };
  return { today: false, text: dayMonth(d, locale) };
}

/** Do not disturb: the NCC registry, the numbers customers asked not to be contacted on, and your own additions. */
export function DndPage() {
  const t = useTranslations('settingsCompliance');
  const locale = useLocale();
  const confirm = useConfirm();
  const fileRef = useRef<HTMLInputElement>(null);
  const [search, setSearch] = useState('');
  const [source, setSource] = useState('');
  const [adding, setAdding] = useState(false);
  const [numbers, setNumbers] = useState('');
  const [result, setResult] = useState<ImportResult | null>(null);
  const sum = useData<ConsentSummary>('/consent/summary').data;
  const list = usePaged<Entry>(`/consent/dnd?limit=100${search ? `&search=${encodeURIComponent(search)}` : ''}${source ? `&source=${source}` : ''}`);
  const add = useDo((nums: string[]) => api.post<{ data: ImportResult }>('/consent/dnd', { numbers: nums, source: 'TENANT' }), { onDone: (r) => { setResult(r.data); setNumbers(''); setAdding(false); } });
  const upload = useDo((csv: string) => api.post<{ data: ImportResult }>('/consent/dnd/import', { csv, source: 'NCC' }), { onDone: (r) => setResult(r.data) });
  const remove = useDo((id: string) => api.delete(`/consent/dnd/${id}`));
  const sync = useDo(() => api.post('/consent/dnd/sync-registry'), { success: t('dnd.synced') });
  const lines = numbers.split(/[\n,;]+/).map((n) => n.trim()).filter(Boolean);
  const n = (v: number | undefined) => (v === undefined ? '—' : v.toLocaleString(locale));
  const d = sum?.dnd;
  const lastNcc = d?.lastNccAt ? dayMonth(d.lastNccAt, locale) : null;

  const tiles: StatItem[] = [
    { key: 'list', label: t('dnd.onList'), value: n(d?.total), sub: t('dnd.onListSub') },
    { key: 'ncc', label: t('dnd.fromNcc'), value: n(d?.ncc), sub: t('dnd.fromNccSub') },
    { key: 'asked', label: t('dnd.asked'), value: n(d?.customerRequest), sub: t('dnd.askedSub') },
    // Blocked calls are not counted anywhere yet, so the tile says so instead of showing zero.
    { key: 'blocked', label: t('dnd.blocked'), value: '—', sub: t('dnd.blockedSub') },
  ];

  const sources = [
    { value: 'NCC', label: t('dnd.sources.NCC') },
    { value: 'CUSTOMER_REQUEST', label: t('dnd.sources.CUSTOMER_REQUEST') },
    { value: 'TENANT', label: t('dnd.sources.TENANT') },
  ];
  const why = (e: Entry) => e.reason || t(`dnd.why.${e.source}`);

  return (
    <SettingsPage
      wide
      title={t('dnd.title')}
      description={t('dnd.description')}
      actions={<button type="button" className={jadeBtn} onClick={() => setAdding(true)}><PlusIcon size={16} aria-hidden />{t('dnd.add')}</button>}
    >
      <section aria-label={t('dnd.registry')} className="flex flex-wrap items-center gap-4 rounded-card bg-surface px-6 py-5 shadow-[0_0_0_1px_var(--k-ring)]">
        <span aria-hidden className="inline-flex size-10 flex-none items-center justify-center rounded-nav bg-jade-tint text-jade-text"><RetryIcon size={18} /></span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex items-baseline gap-2 text-[16px] font-semibold">
            {t('dnd.registry')}
            <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-jade-text">
              <span aria-hidden className="size-1.5 rounded-full bg-jade" />
              {lastNcc ? t('dnd.statusSynced') : t('dnd.statusNever')}
            </span>
          </span>
          <span className="text-[13px] text-slate">{lastNcc ? t('dnd.registrySub', { date: lastNcc, count: d?.ncc ?? 0 }) : t('dnd.registryNever')}</span>
        </span>
        <button type="button" className={outlineBtn} disabled={sync.isPending} onClick={() => sync.mutate(undefined)}><RetryIcon size={16} aria-hidden />{t('dnd.sync')}</button>
      </section>
      <StatCards items={tiles} />
      <div className="flex flex-wrap items-center gap-2">
        <SearchBox value={search} onChange={setSearch} placeholder={t('dnd.find')} className="!w-[284px]" />
        <FilterChip label={t('dnd.source')} value={source} options={sources} onChange={setSource} anyLabel={t('dnd.anySource')} />
        <span className="flex-1" />
        <input ref={fileRef} type="file" accept=".csv,text/csv,text/plain" hidden aria-label={t('dnd.importFile')} onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) upload.mutate(await f.text()); }} />
        <button type="button" className="inline-flex h-8 items-center gap-2 rounded-nav border-0 bg-transparent px-3 text-[14px] font-medium text-slate-strong outline-none hover:bg-surface-sunken focus-visible:ring-2 focus-visible:ring-focus" onClick={() => fileRef.current?.click()}>
          <DownloadIcon size={16} aria-hidden />{t('dnd.import')}
        </button>
      </div>
      {result ? (
        <Banner tone={result.invalid.length ? 'warning' : 'success'} title={t('dnd.result', { added: result.added, updated: result.updated, invalid: result.invalid.length })}>
          {result.invalid.slice(0, 5).map((i) => `${t('dnd.line')} ${i.line}: ${i.value}`).join(' · ')}
        </Banner>
      ) : null}
      <TableFrame footer={list.data ? t('dnd.shown', { shown: list.data.data.length, total: list.data.totalCount }) : undefined}>
        <HeadRow cols={COLS}>
          <span>{t('dnd.cols.number')}</span><span>{t('dnd.cols.why')}</span><span>{t('dnd.cols.blocks')}</span><span>{t('dnd.cols.since')}</span><span />
        </HeadRow>
        {list.data?.data.length === 0 ? <EmptyState title={t('dnd.empty')} icon={<ShieldIcon size={24} />} /> : null}
        {list.data?.data.map((e) => {
          const s = sinceLabel(e.createdAt, locale);
          return (
            <BodyRow key={e.id} cols={COLS} min={52}>
              <span className="font-mono text-[13px]">{prettyNumber(e.e164)}</span>
              <Pill tone={e.source === 'NCC' ? 'jade' : 'neutral'} className="!h-[22px] !rounded-tag !font-medium">{why(e)}</Pill>
              <span className="text-slate-strong">{t('dnd.blocksAll')}</span>
              <span className="text-slate-strong tabular-nums">{s.today ? t('dnd.today') : s.text}</span>
              <RowMenu label={t('dnd.rowActions')} items={[{ label: t('dnd.remove'), icon: <TrashIcon size={16} />, danger: true, onSelect: async () => { if (await confirm({ title: t('dnd.removeTitle', { number: e.e164 }), confirmLabel: t('dnd.remove'), danger: true })) remove.mutate(e.id); } }]} />
            </BodyRow>
          );
        })}
      </TableFrame>

      <Dialog
        open={adding} onOpenChange={setAdding} title={t('dnd.add')} closeLabel={t('close')}
        footer={<><Button variant="ghost" onClick={() => setAdding(false)}>{t('cancel')}</Button><Button variant="primary" disabled={!lines.length} loading={add.isPending} onClick={() => add.mutate(lines)}>{t('dnd.addButton')}</Button></>}
      >
        <Field label={t('dnd.numbers')} hint={t('dnd.numbersHint')}>{(id) => <Textarea id={id} rows={4} value={numbers} onChange={(e) => setNumbers(e.target.value)} />}</Field>
      </Dialog>
    </SettingsPage>
  );
}
