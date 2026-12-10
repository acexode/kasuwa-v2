'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { Skeleton } from '@kasuwa/ui';
import { btnPrimary32, CardHead, fmt, TypeChip } from '@/features/channels/ch-ui';
import { dayTime } from '@/features/relay/detail-ui';
import { BodyRow, HeadRow, Pill, relRowBtn, Surface } from '@/features/relay/relay-ui';
import { LabelledSelect } from '@/features/settings/you-ui';
import { useConfirm } from '@/shell/confirm';
import { notify } from '@/shell/notify';
import { useOwnerOptions, useRunTransfer, useTransfers, type TransferResult } from './use-owner-transfers';

const OBJECTS = ['lead', 'company', 'person', 'opportunity', 'ticket'];
const COLS = '150px 110px minmax(0,1.4fr) 90px 90px 110px';
const ANY = '_any';

/** Moves every record one member owns to another member, with a preview first. Each run is logged below. */
export function OwnerTransfersTab({ canEdit }: { canEdit: boolean }) {
  const t = useTranslations('w24d.transfers');
  const locale = useLocale();
  const confirm = useConfirm();
  const owners = useOwnerOptions();
  const history = useTransfers();
  const run = useRunTransfer();
  const [object, setObject] = useState('lead');
  const [from, setFrom] = useState(ANY);
  const [to, setTo] = useState('');
  const [result, setResult] = useState<TransferResult | null>(null);
  const nameOf = (id: string | null) => (id ? owners.data?.find((o) => o.id === id)?.name ?? id : t('unassigned'));
  const ready = canEdit && !!to && from !== to;
  const input = (dryRun: boolean) => ({ object, fromOwnerId: from === ANY ? null : from, toOwnerId: to, dryRun });

  const preview = () => run.mutate(input(true), { onSuccess: setResult, onError: (e) => notify.error(e, t('failed')) });
  const move = async () => {
    if (!(await confirm({ title: t('confirmTitle'), description: t('confirmBody', { from: nameOf(from === ANY ? null : from), to: nameOf(to), object: t(`objects.${object}`) }), confirmLabel: t('move'), danger: true }))) return;
    run.mutate(input(false), { onSuccess: (r) => { setResult(r); notify.success(t('moved', { n: r.transferred })); }, onError: (e) => notify.error(e, t('failed')) });
  };

  return (
    <div className="flex flex-col gap-5">
      <Surface className="flex flex-col gap-4 p-6">
        <CardHead title={t('title')} hint={t('lead')} />
        <div className="grid gap-4 md:grid-cols-3">
          <LabelledSelect label={t('object')} value={object} onValueChange={(v) => { setObject(v); setResult(null); }} options={OBJECTS.map((o) => ({ value: o, label: t(`objects.${o}`) }))} disabled={!canEdit} />
          <LabelledSelect label={t('from')} value={from} onValueChange={(v) => { setFrom(v); setResult(null); }} disabled={!canEdit} options={[{ value: ANY, label: t('unassigned') }, ...(owners.data ?? []).map((o) => ({ value: o.id, label: o.name }))]} />
          <LabelledSelect label={t('to')} value={to} onValueChange={(v) => { setTo(v); setResult(null); }} disabled={!canEdit} options={(owners.data ?? []).map((o) => ({ value: o.id, label: o.name }))} />
        </div>
        {result ? (
          <p role="status" className="m-0 rounded-nav bg-jade-tint px-3 py-2 text-[14px] text-jade-text">
            {result.dryRun ? t('previewResult', { n: result.matched, object: t(`objects.${object}`) }) : t('doneResult', { n: result.transferred, total: result.matched })}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={relRowBtn} disabled={!ready || run.isPending} onClick={preview}>{t('preview')}</button>
          <button type="button" className={`${btnPrimary32} !h-9`} disabled={!ready || run.isPending || !result?.dryRun} onClick={() => void move()}>{t('move')}</button>
          <span className="text-[13px] text-slate">{canEdit ? t('previewFirst') : t('adminOnly')}</span>
        </div>
      </Surface>
      <Surface className="overflow-x-auto">
        <div className="p-6 pb-3"><CardHead title={t('history')} /></div>
        <div role="table" aria-label={t('history')} className="min-w-[720px]">
          <HeadRow cols={COLS}><span>{t('cols.when')}</span><span>{t('cols.object')}</span><span>{t('cols.owners')}</span><span className="text-right">{t('cols.found')}</span><span className="text-right">{t('cols.moved')}</span><span>{t('cols.mode')}</span></HeadRow>
          {history.isLoading ? <div className="p-4"><Skeleton className="h-20 w-full" /></div> : null}
          {(history.data ?? []).map((h) => (
            <BodyRow key={h.id} cols={COLS} min={52}>
              <span className="text-[13px] tabular-nums text-slate-strong">{dayTime(h.createdAt, locale)}</span>
              <TypeChip>{t(`objects.${h.object}`)}</TypeChip>
              <span className="truncate text-[14px]">{nameOf(h.fromOwnerId)} <span className="text-slate">→</span> {nameOf(h.toOwnerId)}</span>
              <span className="text-right tabular-nums">{fmt(h.matched, locale)}</span>
              <span className="text-right tabular-nums">{fmt(h.transferred, locale)}</span>
              <Pill tone={h.dryRun ? 'neutral' : 'jade'}>{h.dryRun ? t('modePreview') : t('modeMoved')}</Pill>
            </BodyRow>
          ))}
          {history.data && !history.data.length ? <p className="m-0 px-5 py-8 text-center text-[13px] text-slate">{t('empty')}</p> : null}
          {history.error ? <p role="alert" className="m-0 px-5 py-6 text-center text-[13px] text-status-critical-text">{t('loadError')}</p> : null}
        </div>
      </Surface>
    </div>
  );
}
