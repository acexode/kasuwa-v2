'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { AlertIcon, EmptyState, PlusIcon, Skeleton } from '@kasuwa/ui';
import { btnPrimary32, fmt, MoreMenu, NoteBar, StatusDot, TypeChip, timeAgo } from '@/features/channels/ch-ui';
import { dayTime } from '@/features/relay/detail-ui';
import { BodyRow, HeadRow, Pill, RelayTabs, relRowBtn, Surface } from '@/features/relay/relay-ui';
import { SettingsPage } from '@/features/settings/chrome';
import { MonoChip, LetterMark } from '@/features/settings/integrations/intg-ui';
import { useMyProfile } from '@/features/settings/profile/use-profile';
import { useConfirm } from '@/shell/confirm';
import { notify } from '@/shell/notify';
import { OwnerTransfersTab } from './owner-transfers-tab';
import { useDeleteSync, useRunSync, useSetSyncActive, useSyncRuns, useWarehouseSyncs, type SyncRow } from './use-warehouse-syncs';
import { WarehouseSyncSheet } from './warehouse-sync-sheet';

const COLS = 'minmax(0,1.3fr) minmax(0,1.5fr) 110px 150px 112px 40px';
const RUN_COLS = '170px 110px minmax(0,1fr) 90px minmax(0,1.6fr)';
const sum = (r: Record<string, number>) => Object.values(r).reduce((n, v) => n + v, 0);
const seconds = (a: string, b: string | null) => (b ? Math.max(1, Math.round((new Date(b).getTime() - new Date(a).getTime()) / 1000)) : null);

function RunHistory({ sync }: { sync: SyncRow }) {
  const t = useTranslations('w24d.warehouse');
  const locale = useLocale();
  const runs = useSyncRuns(sync.id);
  return (
    <Surface className="overflow-x-auto">
      <div className="flex flex-col gap-0.5 p-6 pb-3"><span className="text-lg font-semibold">{t('runs.title', { name: sync.name })}</span><span className="text-[13px] text-slate">{t('runs.lead')}</span></div>
      <div role="table" aria-label={t('runs.title', { name: sync.name })} className="min-w-[720px]">
        <HeadRow cols={RUN_COLS}><span>{t('runs.started')}</span><span>{t('runs.result')}</span><span>{t('runs.rows')}</span><span className="text-right">{t('runs.took')}</span><span>{t('runs.detail')}</span></HeadRow>
        {runs.isLoading ? <div className="p-4"><Skeleton className="h-16 w-full" /></div> : null}
        {(runs.data ?? []).map((r) => (
          <BodyRow key={r.id} cols={RUN_COLS} min={52}>
            <span className="text-[13px] tabular-nums text-slate-strong">{dayTime(r.startedAt, locale)}</span>
            <Pill tone={r.status === 'SUCCESS' ? 'jade' : r.status === 'PARTIAL' ? 'champagne' : 'critical'}>{t(`runs.status.${r.status}`)}</Pill>
            <span className="tabular-nums">{fmt(sum(r.rowsExported), locale)}</span>
            <span className="text-right text-[13px] tabular-nums text-slate-strong">{seconds(r.startedAt, r.finishedAt) ?? '—'} s</span>
            <span className="truncate text-[13px] text-slate" title={r.error ?? undefined}>{r.error ?? '—'}</span>
          </BodyRow>
        ))}
        {runs.data && !runs.data.length ? <p className="m-0 px-5 py-8 text-center text-[13px] text-slate">{t('runs.empty')}</p> : null}
        {runs.error ? <p role="alert" className="m-0 px-5 py-6 text-center text-[13px] text-status-critical-text">{t('loadError')}</p> : null}
      </div>
    </Surface>
  );
}

function SyncsTab({ canEdit, onNew }: { canEdit: boolean; onNew: () => void }) {
  const t = useTranslations('w24d.warehouse');
  const locale = useLocale();
  const confirm = useConfirm();
  const syncs = useWarehouseSyncs();
  const run = useRunSync();
  const setActive = useSetSyncActive();
  const remove = useDeleteSync();
  const [selected, setSelected] = useState<string | null>(null);
  const rows = syncs.data ?? [];
  const sel = rows.find((s) => s.id === (selected ?? rows[0]?.id)) ?? null;
  const stale = rows.filter((s) => s.isActive && s.lastRunAt === null);

  return (
    <>
      {stale.length ? <NoteBar icon={<AlertIcon size={16} />}><b className="text-ink">{t('neverRan', { name: stale[0]!.name })}</b> {t('neverRanHint')}</NoteBar> : null}
      {syncs.isLoading ? <Skeleton className="h-40 w-full" /> : syncs.error ? <NoteBar icon={<AlertIcon size={16} />}>{t('loadError')}</NoteBar> : rows.length === 0 ? (
        <Surface className="p-6"><EmptyState title={t('empty')} description={t('emptyHint')} action={canEdit ? <button type="button" className={`${btnPrimary32} !h-9`} onClick={onNew}><PlusIcon size={16} />{t('new')}</button> : undefined} /></Surface>
      ) : (
        <Surface className="overflow-x-auto">
          <div role="table" aria-label={t('title')} className="min-w-[820px]">
            <HeadRow cols={COLS}><span>{t('cols.sync')}</span><span>{t('cols.objects')}</span><span>{t('cols.every')}</span><span>{t('cols.last')}</span><span /><span /></HeadRow>
            {rows.map((s) => (
              <BodyRow key={s.id} cols={COLS} min={64} onClick={() => setSelected(s.id)} className={`cursor-pointer last:border-b-0 ${sel?.id === s.id ? 'bg-jade-tint' : ''}`}>
                <span className="flex min-w-0 items-center gap-3">
                  <LetterMark name={t(`drivers.${s.driver}`)} size={32} />
                  <button type="button" aria-pressed={sel?.id === s.id} className="flex min-w-0 flex-col border-0 bg-transparent p-0 text-left" onClick={() => setSelected(s.id)}>
                    <span className="truncate text-[14px] font-semibold">{s.name}</span>
                    <span className="truncate font-mono text-[12px] text-slate">{t(`drivers.${s.driver}`)} · {s.targetSchema}</span>
                  </button>
                </span>
                <span className="flex min-w-0 flex-wrap gap-1.5">{s.objects.map((o) => <MonoChip key={o}>{o}</MonoChip>)}</span>
                <TypeChip>{t(`intervals.${s.intervalMinutes}`, { n: s.intervalMinutes })}</TypeChip>
                <span className="flex flex-col"><StatusDot tone={s.isActive ? 'ok' : 'off'}>{s.isActive ? t('active') : t('paused')}</StatusDot><span className="text-[12px] text-slate">{s.lastRunAt ? timeAgo(s.lastRunAt, locale) : t('never')}</span></span>
                <button type="button" className={relRowBtn} disabled={!canEdit || run.isPending} onClick={(e) => { e.stopPropagation(); run.mutate(s.id, { onSuccess: () => notify.success(t('runStarted', { name: s.name })), onError: (er) => notify.error(er, t('failed')) }); }}>{t('runNow')}</button>
                {canEdit ? <MoreMenu label={t('actions')} items={[
                  { label: s.isActive ? t('pause') : t('resume'), onSelect: () => setActive.mutate({ id: s.id, isActive: !s.isActive }) },
                  { label: t('delete'), danger: true, onSelect: async () => { if (await confirm({ title: t('deleteTitle', { name: s.name }), description: t('deleteBody'), danger: true })) remove.mutate(s.id); } },
                ]} /> : <span />}
              </BodyRow>
            ))}
          </div>
        </Surface>
      )}
      {sel ? <RunHistory key={sel.id} sync={sel} /> : null}
    </>
  );
}

/** Settings → Integrations → Data warehouse: scheduled copies of CRM objects into BigQuery, Snowflake or Postgres, and bulk owner transfers. */
export function DataWarehousePage() {
  const t = useTranslations('w24d.warehouse');
  const profile = useMyProfile();
  const canEdit = profile.data?.permissionFlags.includes('REVENUE_ADMIN') ?? false;
  const [tab, setTab] = useState<'syncs' | 'transfers'>('syncs');
  const [adding, setAdding] = useState(false);
  return (
    <SettingsPage wide title={t('title')} description={t('description')}
      actions={tab === 'syncs' && canEdit ? <button type="button" className={`${btnPrimary32} !h-9`} onClick={() => setAdding(true)}><PlusIcon size={16} />{t('new')}</button> : undefined}
      tabs={<RelayTabs label={t('tabs')} value={tab} onChange={(k) => setTab(k as 'syncs' | 'transfers')} tabs={[{ key: 'syncs', label: t('tabSyncs') }, { key: 'transfers', label: t('tabTransfers') }]} />}>
      {!profile.isLoading && !canEdit ? <NoteBar icon={<AlertIcon size={16} />}><b className="text-ink">{t('adminOnly')}</b> {t('adminOnlyHint')}</NoteBar> : null}
      {tab === 'syncs' ? <SyncsTab canEdit={canEdit} onNew={() => setAdding(true)} /> : <OwnerTransfersTab canEdit={canEdit} />}
      <WarehouseSyncSheet open={adding} onClose={() => setAdding(false)} />
    </SettingsPage>
  );
}
