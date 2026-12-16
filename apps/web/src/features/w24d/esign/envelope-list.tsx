'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { Banner, Button, Dialog, DownloadIcon, Field, Sheet, Skeleton, Tag, Textarea } from '@kasuwa/ui';
import { dayTime, FeedItem, shortDay } from '@/features/relay/detail-ui';
import { Pill } from '@/features/relay/relay-ui';
import { notify } from '@/shell/notify';
import { useEnvelopeAction, useEnvelopeAudit, useEnvelopeDetail, useEnvelopeDownloads, useEnvelopes, type EnvelopeRow, type EnvelopeStatus } from './use-envelopes';

const COLOR: Record<EnvelopeStatus, 'gray' | 'blue' | 'orange' | 'green' | 'red'> = { DRAFT: 'gray', SENT: 'blue', IN_PROGRESS: 'orange', COMPLETED: 'green', DECLINED: 'red', VOIDED: 'gray', EXPIRED: 'gray' };
const eyebrow = 'text-[12px] font-medium tracking-[0.06em] text-slate uppercase';

function EnvelopeSheet({ envelope, object, recordId, canSend, onClose }: { envelope: EnvelopeRow; object: string; recordId: string; canSend: boolean; onClose: () => void }) {
  const t = useTranslations('w24d.esign');
  const locale = useLocale();
  const signers = useEnvelopeDetail(envelope.id).data?.signers ?? [];
  const audit = useEnvelopeAudit(envelope.id);
  const downloads = useEnvelopeDownloads(envelope.id);
  const act = useEnvelopeAction(object, recordId);
  const [voiding, setVoiding] = useState(false);
  const [reason, setReason] = useState('');
  const views = signers.reduce((n, s) => n + s.viewCount, 0);
  const seconds = signers.reduce((n, s) => n + s.viewSeconds, 0);
  const live = envelope.status === 'SENT' || envelope.status === 'IN_PROGRESS';
  const done = (msg: string) => ({ onSuccess: () => notify.success(msg), onError: (e: unknown) => notify.error(e, t('failed')) });

  return (
    <Sheet open onOpenChange={(o) => !o && onClose()} title={envelope.name} subtitle={<Tag color={COLOR[envelope.status]}>{t(`status.${envelope.status}`)}</Tag>} closeLabel={t('close')}
      footer={canSend ? (
        <>
          {envelope.status === 'DRAFT' ? <Button variant="primary" loading={act.isPending} onClick={() => act.mutate({ id: envelope.id, kind: 'send' }, done(t('sentToast')))}>{t('send')}</Button> : null}
          {live ? <Button variant="secondary" loading={act.isPending} onClick={() => act.mutate({ id: envelope.id, kind: 'remind' }, done(t('remindedToast')))}>{t('remind')}</Button> : null}
          {envelope.status === 'DRAFT' || live ? <Button variant="danger" onClick={() => setVoiding(true)}>{t('void')}</Button> : null}
        </>
      ) : undefined}>
      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-5">
        {!canSend ? <Banner tone="info">{t('readOnly')}</Banner> : null}
        <section className="flex flex-col gap-2" aria-label={t('signers')}>
          <span className={eyebrow}>{t('signers')}</span>
          {!signers.length ? <p className="m-0 text-[13px] text-slate">{t('noSigners')}</p> : null}
          {signers.map((s) => (
            <div key={s.id} className="flex items-center justify-between gap-3 border-b border-divider pb-2 last:border-b-0">
              <span className="min-w-0"><span className="block truncate text-[14px] font-semibold">{s.name}</span><span className="block truncate text-[12px] text-slate">{s.email} · {t.has('role.' + s.role) ? t('role.' + s.role) : s.role}</span>{s.declineReason ? <span className="mt-0.5 block text-[12.5px] text-slate-strong">{t('declineReasonLine', { reason: s.declineReason })}</span> : null}</span>
              <span className="flex flex-none flex-col items-end gap-0.5"><Pill tone={s.status === 'SIGNED' ? 'jade' : s.status === 'DECLINED' ? 'critical' : 'neutral'}>{t(`signer.${s.status}`)}</Pill>
                <span className="text-[12px] text-slate">{s.viewCount ? t('viewedTimes', { n: s.viewCount, when: shortDay(s.lastViewedAt!, locale) }) : t('notOpened')}</span></span>
            </div>
          ))}
        </section>
        <section className="flex flex-col gap-1" aria-label={t('tracking')}>
          <span className={eyebrow}>{t('tracking')}</span>
          <p className="m-0 text-[14px]">{views ? t('trackingLine', { views, time: seconds >= 60 ? t('durMin', { n: Math.round(seconds / 60) }) : t('durSec', { n: seconds }) }) : t('noViews')}</p>
        </section>
        <section className="flex flex-col gap-2" aria-label={t('downloads')}>
          <span className={eyebrow}>{t('downloads')}</span>
          {downloads.isLoading ? <Skeleton className="h-8 w-full" /> : null}
          <div className="flex flex-wrap gap-2">
            {(['original', 'signed', 'certificate'] as const).map((k) => downloads.data?.[k]
              ? <a key={k} href={downloads.data[k]!} download className="inline-flex"><Button variant="secondary" size="sm" leftIcon={<DownloadIcon size={14} />}>{t(`file.${k}`)}</Button></a>
              : <Button key={k} variant="secondary" size="sm" disabled>{t(`file.${k}`)}</Button>)}
          </div>
        </section>
        <section className="flex flex-col gap-2" aria-label={t('audit')}>
          <span className={eyebrow}>{t('audit')}</span>
          {audit.error ? <Banner tone="danger">{t('loadError')}</Banner> : null}
          {audit.isLoading ? <Skeleton className="h-24 w-full" /> : null}
          {audit.data && !audit.data.length ? <p className="m-0 text-[13px] text-slate">{t('noAudit')}</p> : null}
          {(audit.data ?? []).map((e, i) => {
            const who = signers.find((s) => s.id === e.signerId)?.name;
            return <FeedItem key={`${e.hash}-${i}`} icon={<span className="size-2 rounded-full bg-jade" />} title={t.has(`event.${e.type}`) ? t(`event.${e.type}`) : e.type} sub={<>{dayTime(e.at, locale)}{who ? ` · ${who}` : ''}{e.ip ? ` · ${e.ip}` : ''}</>} />;
          })}
        </section>
      </div>
      <Dialog open={voiding} onOpenChange={setVoiding} title={t('voidTitle')} description={t('voidLead')} closeLabel={t('close')}
        footer={<><Button variant="ghost" onClick={() => setVoiding(false)}>{t('cancel')}</Button><Button variant="danger" loading={act.isPending} onClick={() => act.mutate({ id: envelope.id, kind: 'void', reason }, { ...done(t('voidedToast')), onSuccess: () => { notify.success(t('voidedToast')); setVoiding(false); onClose(); } })}>{t('voidConfirm')}</Button></>}>
        <Field label={t('voidReason')}>{(id) => <Textarea id={id} rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
      </Dialog>
    </Sheet>
  );
}

/** Signature requests for a record, each with the people who must sign, who has opened it, and the actions that fit its status. */
export function EnvelopeList({ object, recordId, canSend }: { object: string; recordId: string; canSend: boolean }) {
  const t = useTranslations('w24d.esign');
  const locale = useLocale();
  const envelopes = useEnvelopes(object, recordId);
  const rows = envelopes.data ?? [];
  const [open, setOpen] = useState<string | null>(null);
  const current = rows.find((e) => e.id === open);
  if (envelopes.isLoading) return <Skeleton className="h-16 w-full" />;
  if (envelopes.error) return <Banner tone="danger">{t('loadError')}</Banner>;
  if (!rows.length) return null;
  return (
    <div className="flex flex-col gap-1 border-t border-border pt-2" data-testid="envelope-list">
      <strong className="text-sm">{t('title')}</strong>
      {rows.map((e) => {
        return (
          <div key={e.id} className="flex flex-wrap items-center gap-2 text-sm">
            <span className="min-w-0 flex-1 truncate">{e.name}</span>
            <Tag color={COLOR[e.status]}>{t(`status.${e.status}`)}</Tag>
            <span className="text-fg-muted">{e.sentAt ? t('sentOn', { when: shortDay(e.sentAt, locale) }) : t('notSent', { when: shortDay(e.createdAt, locale) })}</span>
            <Button size="sm" variant="ghost" onClick={() => setOpen(e.id)}>{t('manage')}</Button>
          </div>
        );
      })}
      {current ? <EnvelopeSheet envelope={current} object={object} recordId={recordId} canSend={canSend} onClose={() => setOpen(null)} /> : null}
    </div>
  );
}
