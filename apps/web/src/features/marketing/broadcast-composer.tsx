'use client';

import { useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { CheckIcon, ChevronDownIcon, initials, Select } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { useFormat } from '@/lib/preferences';
import { DButton, RING } from '@/features/quotes/design';
import { useMk, useMkAction, useRecords, type IntegrationStatus } from './hooks';

type Estimate = { recipients: number; excluded: Record<string, number>; messageParts: number; currencyCode: string; totalMinor: string; breakdown: { callingCode: string; recipients: number; subtotalMinor: string }[]; fxMissing: boolean; approximate: boolean };

const BOX = `flex min-h-[34px] items-center rounded-[8px] px-2.5 text-[14px] ${RING}`;

function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3 border-b border-divider py-5 first:pt-4">
      <h2 className="m-0 flex items-baseline gap-2 text-[18px] font-semibold"><span className="text-[12px] font-normal text-slate tabular-nums">{n}</span>{title}</h2>
      {children}
    </section>
  );
}

function Label({ children, mono }: { children: ReactNode; mono?: boolean }) {
  return <span className={`text-[12px] font-medium text-slate ${mono ? 'font-mono' : ''}`}>{children}</span>;
}

/** Phone mock showing the message as the contact will see it. */
function Phone({ workspace, channel, text }: { workspace: string; channel: 'whatsapp' | 'sms'; text: string }) {
  const t = useTranslations('marketing');
  return (
    <div className="flex flex-col items-center gap-2.5">
      <span className="text-[11px] font-semibold tracking-[0.08em] text-slate">{t('broadcasts.ui.previewHead').toUpperCase()}</span>
      <div className="w-[300px] rounded-[40px] border-[10px] border-ink bg-surface">
        <div className="flex items-center gap-2.5 border-b border-divider px-3.5 py-3">
          <span className="flex size-9 items-center justify-center rounded-full bg-status-offline-tint text-[11px] font-bold text-slate-strong">{initials(workspace)}</span>
          <span className="flex flex-col"><span className="text-[14px] font-semibold">{workspace}</span><span className="text-[12px] text-slate">{channel === 'whatsapp' ? t('broadcasts.ui.businessAccount') : t('broadcasts.ui.smsSender')}</span></span>
        </div>
        <div className="flex min-h-[360px] flex-col justify-end bg-seg-track p-3">
          <div className="rounded-[10px] bg-surface p-3 text-[14px] leading-[1.45] whitespace-pre-wrap shadow-[0_0_0_1px_var(--k-ring)]">
            {text || <span className="text-text-disabled">{t('broadcasts.ui.previewEmpty')}</span>}
            {channel === 'whatsapp' && text && <div className="mt-2 text-[12px] text-slate">{t('broadcasts.ui.stopLine')}</div>}
          </div>
        </div>
      </div>
    </div>
  );
}

/** Broadcast composer: four steps, the message as it arrives, and a "before you send" panel with consent exclusions and cost. */
export function BroadcastComposer({ workspace }: { workspace: string }) {
  const t = useTranslations('marketing');
  const f = useFormat();
  const status = useMk<IntegrationStatus>('/marketing/status');
  const segments = useRecords<{ name: string; objectType: string; contactableCount: number; memberCount: number }>('segment');
  const [name, setName] = useState('');
  const [channel, setChannel] = useState<'whatsapp' | 'sms'>('whatsapp');
  const [segmentId, setSegmentId] = useState<string | undefined>();
  const [template, setTemplate] = useState('');
  const [params, setParams] = useState('');
  const [body, setBody] = useState('');
  const [at, setAt] = useState('');
  const [est, setEst] = useState<{ id: string; e: Estimate } | null>(null);
  const [open, setOpen] = useState(true);
  const segment = (segments.data ?? []).find((s) => s.id === segmentId);

  const create = useMkAction(async () => {
    const r = await api.post<{ data: { id: string } }>('/marketing/broadcasts', { name, channel, segmentId, template: { name: template || undefined, params: params.split(',').map((p) => p.trim()).filter(Boolean), body: body || undefined } });
    return { id: r.data.id, e: (await api.get<{ data: Estimate }>(`/marketing/broadcasts/${r.data.id}/estimate`)).data };
  }, { onDone: (r) => setEst(r) });
  const start = useMkAction((id: string) => api.post(`/marketing/broadcasts/${id}/start`, at ? { at: new Date(at).toISOString() } : {}), { success: t('broadcasts.started'), onDone: () => { setEst(null); setName(''); setBody(''); setTemplate(''); setParams(''); } });
  const canStart = status.data?.channelsConfigured !== false;
  const ready = !!name.trim() && !!segmentId && (channel === 'whatsapp' ? !!template : !!body);
  const excluded = est ? Object.entries(est.e.excluded) : [];
  const excludedTotal = excluded.reduce((n, [, c]) => n + c, 0);
  const inSegment = est ? est.e.recipients + excludedTotal : (segment?.memberCount ?? 0);
  const preview = channel === 'whatsapp' ? `${template ? `${template}\n` : ''}${params.split(',').map((p) => p.trim()).filter(Boolean).join(' · ')}` : body;
  const when = at ? new Date(at).toLocaleString(f.locale, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';

  return (
    <div className="grid grid-cols-[minmax(0,1fr)_330px_340px] items-start gap-6 px-6 pb-6 max-xl:grid-cols-[minmax(0,1fr)_340px] max-lg:grid-cols-1 max-sm:px-4">
      <div className="flex min-w-0 flex-col">
        <Step n={1} title={t('broadcasts.ui.channel')}>
          <div role="tablist" aria-label={t('broadcasts.ui.channel')} className="flex gap-0.5 rounded-[9px] bg-seg-track p-0.5">
            {(['whatsapp', 'sms'] as const).map((c) => (
              <button key={c} type="button" role="tab" aria-selected={channel === c} onClick={() => setChannel(c)} className={`h-[30px] flex-1 rounded-[7px] text-[13px] ${channel === c ? 'bg-surface font-semibold text-ink shadow-[0_1px_2px_rgb(16_24_40/0.08)]' : 'font-medium text-slate-strong'}`}>{c === 'whatsapp' ? 'WhatsApp' : 'SMS'}</button>
            ))}
          </div>
        </Step>
        <Step n={2} title={t('broadcasts.ui.message')}>
          <label className="flex flex-col gap-1"><Label>{t('broadcasts.name')}</Label>
            <input value={name} onChange={(e) => setName(e.target.value)} className={`${BOX} bg-transparent outline-none focus:shadow-[inset_0_0_0_1.5px_var(--k-jade)]`} /></label>
          {channel === 'whatsapp' ? (
            <>
              <label className="flex flex-col gap-1"><Label>{t('broadcasts.template')}</Label>
                <input value={template} onChange={(e) => setTemplate(e.target.value)} className={`${BOX} bg-transparent font-mono outline-none focus:shadow-[inset_0_0_0_1.5px_var(--k-jade)]`} /><span className="text-[12px] text-slate">{t('broadcasts.templateHint')}</span></label>
              <label className="flex flex-col gap-1"><Label>{t('broadcasts.params')}</Label>
                <input value={params} onChange={(e) => setParams(e.target.value)} className={`${BOX} bg-transparent outline-none focus:shadow-[inset_0_0_0_1.5px_var(--k-jade)]`} /><span className="text-[12px] text-slate">{t('mergeHint')}</span></label>
            </>
          ) : (
            <label className="flex flex-col gap-1"><Label>{t('broadcasts.smsBody')}</Label>
              <textarea rows={4} value={body} onChange={(e) => setBody(e.target.value)} className={`min-h-[88px] rounded-[8px] bg-transparent px-3 py-2.5 text-[14px] leading-[1.55] outline-none focus:shadow-[inset_0_0_0_1.5px_var(--k-jade)] ${RING}`} /><span className="text-[12px] text-slate">{t('broadcasts.smsHint', { count: body.length })}</span></label>
          )}
        </Step>
        <Step n={3} title={t('broadcasts.ui.audience')}>
          <div className="flex flex-col gap-1"><Label>{t('broadcasts.audience')}</Label>
            <Select aria-label={t('broadcasts.audience')} value={segmentId} placeholder={t('broadcasts.pickSegment')} onValueChange={setSegmentId} options={(segments.data ?? []).filter((s) => s.objectType === 'person').map((s) => ({ value: s.id, label: `${s.name} (${s.contactableCount})` }))} />
          </div>
          {segment && <span className="text-[13px] text-slate">{t('broadcasts.ui.segmentCounts', { members: segment.memberCount, contactable: segment.contactableCount })}</span>}
        </Step>
        <Step n={4} title={t('broadcasts.ui.schedule')}>
          <label className="flex flex-col gap-1"><Label>{t('broadcasts.sendAt')}</Label>
            <input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} className={`${BOX} bg-transparent outline-none focus:shadow-[inset_0_0_0_1.5px_var(--k-jade)] max-w-64`} /><span className="text-[12px] text-slate">{t('broadcasts.sendAtHint')}</span></label>
        </Step>
      </div>

      <div className="max-xl:hidden"><Phone workspace={workspace} channel={channel} text={preview} /></div>

      <aside aria-label={t('broadcasts.estimateTitle')} className="flex flex-col gap-3.5 rounded-[14px] p-[18px] shadow-[0_0_0_1px_var(--k-ring)]">
        <span className="text-[11px] font-semibold tracking-[0.08em] text-slate">{t('broadcasts.estimateTitle').toUpperCase()}</span>
        {!est ? (
          <DButton variant="primary" disabled={!ready || create.isPending} onClick={() => create.mutate(undefined)}>{t('broadcasts.estimate')}</DButton>
        ) : (
          <>
            <div className="flex items-baseline justify-between"><span className="text-[14px]">{t('broadcasts.ui.willReceive')}</span><span className="text-[26px] font-semibold tabular-nums">{est.e.recipients.toLocaleString()}</span></div>
            <div className="flex justify-between border-t border-divider pt-3 text-[14px] text-slate-strong"><span>{t('broadcasts.ui.inSegment')}</span><span className="font-medium tabular-nums text-ink">{inSegment.toLocaleString()}</span></div>
            {excludedTotal > 0 && (
              <div className="flex flex-col gap-1.5 text-[14px]">
                <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex items-center gap-1 text-left text-champagne-text"><ChevronDownIcon size={11} className={open ? '' : '-rotate-90'} />{t('broadcasts.excluded')}<span className="ml-auto font-medium tabular-nums">{excludedTotal.toLocaleString()}</span></button>
                {open && <div className="ml-1 flex flex-col gap-1.5 border-l-2 border-champagne pl-3 text-slate-strong">{excluded.map(([k, n]) => <div key={k} className="flex justify-between text-[13.5px]"><span>{t(`broadcasts.reason.${k}`)}</span><span className="font-medium tabular-nums text-ink">{n}</span></div>)}</div>}
              </div>
            )}
            <div className="flex flex-col gap-1 rounded-[10px] bg-surface-sunken p-3.5">
              <span className="text-[13px] text-slate-strong">{t('broadcasts.ui.estimatedCost')}</span>
              <span className="text-[24px] font-semibold tabular-nums">{est.e.approximate ? '≈ ' : ''}{f.money({ amountMinor: est.e.totalMinor, currencyCode: est.e.currencyCode })}</span>
              <span className="text-[12px] leading-normal text-slate">{t('broadcasts.ui.costNote', { parts: est.e.messageParts })}</span>
              {est.e.fxMissing && <span className="text-[12px] text-slate">{t('broadcasts.fxMissing')}</span>}
            </div>
            <ul className="m-0 flex list-none flex-col gap-2.5 p-0 text-[13.5px]">
              <li className="flex gap-2.5"><CheckIcon size={14} /><span><strong className="block font-semibold">{t('broadcasts.ui.consentChecked')}</strong><span className="text-slate">{t('broadcasts.ui.consentCheckedBody')}</span></span></li>
            </ul>
            <button type="button" disabled={!canStart || est.e.recipients === 0 || start.isPending} onClick={() => start.mutate(est.id)} className="inline-flex h-11 items-center justify-center gap-2 rounded-[10px] bg-jade px-3 text-[14px] font-semibold text-fg-on-primary shadow-[inset_0_1px_0_rgb(255_255_255/0.18)] disabled:bg-surface-sunken disabled:text-text-disabled">
              {at ? t('broadcasts.ui.scheduleFor', { when }) : t('broadcasts.sendNow')}
            </button>
            <DButton variant="secondary" onClick={() => setEst(null)}>{t('broadcasts.discard')}</DButton>
          </>
        )}
      </aside>
    </div>
  );
}
