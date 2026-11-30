'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { CheckIcon, CloseIcon, initials, MoreIcon, PreviewIcon } from '@kasuwa/ui';
import { getTenant } from '@/lib/api';
import { useTitle } from '@/features/fields/titles';
import { useCommerceGet, type Row } from '@/features/catalog/commerce';
import { RING, StatusChip, type ChipTone } from './design';

export type MobileLine = { name: string; quantity: string; total: string };
export type MobileQuoteProps = {
  number: string; version: number; status: string; tone: ChipTone; statusLabel: string; account: string; contactId: string | null; total: string; currency: string; validUntil: string | null;
  rows: { label: string; value: string }[]; lines: MobileLine[]; signed: boolean; workspace: string; sending: boolean; link: string | null;
  onSend: (channel: 'whatsapp' | 'email', includeSign: boolean, message: string) => void; onPdf: () => void; onMore: () => void;
};

export const placeholderLink = (number: string) => `sign.kasuwa.ng/${number.toLowerCase()}`;

/** Phone layout for an approved or sent quote: summary, a send sheet, then tracking once it has gone out. */
export function QuoteMobile(p: MobileQuoteProps) {
  const t = useTranslations('quotes.mobile');
  const [sheet, setSheet] = useState(false);
  const [channel, setChannel] = useState<'whatsapp' | 'email'>('whatsapp');
  const [sign, setSign] = useState(true);
  const person = useTitle({ kind: 'record', object: 'person' }, p.contactId);
  const record = useCommerceGet<Row & { phone?: string | null }>(`/records/person/${p.contactId}`, !!p.contactId);
  const first = (person.data?.label ?? '').split(' ')[0] ?? '';
  const sent = p.status === 'SENT' || p.status === 'ACCEPTED';
  const message = t('message', { name: first, number: p.number, workspace: p.workspace, total: p.total, date: p.validUntil ?? '', link: p.link ?? placeholderLink(p.number) });
  const steps = [
    { k: 'sent', on: true }, { k: 'delivered', on: false }, { k: 'opened', on: false }, { k: 'signing', on: false }, { k: 'signed', on: p.signed },
  ];
  return (
    <div className="relative flex min-h-[calc(100dvh-56px-74px)] flex-col bg-canvas">
      <header className="flex h-14 flex-none items-center gap-1 border-b border-ring bg-surface px-1.5">
        <a href={`/${getTenant()}/quotes`} aria-label={t('back')} className="flex size-11 items-center justify-center rounded-[10px] text-ink"><CloseIcon size={20} /></a>
        <span className="flex min-w-0 flex-col"><span className="text-[16px] leading-tight font-semibold">{p.number}</span><span className="truncate text-[12.5px] text-slate">{sent && p.status === 'SENT' ? t('sentLabel') : [p.account, first && t('toName', { name: person.data?.label ?? first })].filter(Boolean).join(' · ')}</span></span>
        <span className="flex-1" />
        <button type="button" aria-label={t('more')} onClick={p.onMore} className="flex size-11 items-center justify-center rounded-[10px] text-slate-strong"><MoreIcon size={18} /></button>
      </header>
      {sent ? (
        <div className="flex flex-1 flex-col gap-3.5 p-4">
          <div className="flex flex-col gap-1">
            <span className="inline-flex items-center gap-2 text-[20px] font-semibold"><CheckIcon size={18} />{t('sentTo', { name: first })}</span>
            <span className="text-[13.5px] text-slate-strong">{t('sentBody')}</span>
          </div>
          <ul className="m-0 flex list-none flex-col p-0">
            {steps.map((s) => (
              <li key={s.k} className={`flex items-center gap-3 border-b border-divider py-3 text-[15px] ${s.on ? 'text-ink' : 'text-text-disabled'}`}><CheckIcon size={15} />{t(`step.${s.k}`)}</li>
            ))}
          </ul>
          <p className="m-0 rounded-[10px] bg-surface-sunken p-3 text-[13px] leading-normal text-slate-strong">{t('afterSign')}</p>
        </div>
      ) : (
        <>
          <div className="flex flex-1 flex-col">
            <div className="flex items-baseline justify-between px-4 pt-[18px] pb-2">
              <h2 className="m-0 text-xs font-semibold tracking-[0.08em] text-slate-strong uppercase">{t('review')}</h2>
              <StatusChip tone={p.tone}>{p.statusLabel}</StatusChip>
            </div>
            <section aria-label={t('review')} className="border-y border-ring bg-surface">
              {p.lines.map((l, i) => (
                <div key={i} className="flex min-h-[52px] items-center justify-between gap-3 px-4 py-2 shadow-[inset_0_-1px_0_var(--k-divider)]">
                  <span className="flex min-w-0 flex-col"><span className="truncate text-[15px]">{l.name}</span><span className="text-[12px] text-tag-sky-fg tabular-nums">× {l.quantity}</span></span>
                  <span className="text-[15px] whitespace-nowrap tabular-nums">{l.total}</span>
                </div>
              ))}
              <div className="flex flex-col px-4 pt-1">
                {p.rows.map((r) => <div key={r.label} className="flex items-baseline justify-between py-2 text-[15px]"><span className="text-slate-strong">{r.label}</span><span className="whitespace-nowrap tabular-nums">{r.value}</span></div>)}
              </div>
              <div className="mx-4 flex items-baseline justify-between border-t border-ring pt-3 pb-1">
                <span className="text-[17px] font-semibold">{t('total')}</span>
                <span className="text-[18px] font-semibold tracking-[-0.01em] tabular-nums">{p.total}</span>
              </div>
              <p className="m-0 px-4 pt-0.5 pb-3 text-[12.5px] text-slate">{p.number}{p.validUntil ? ` · ${t('validUntil', { date: p.validUntil })}` : ''} · {p.currency}</p>
            </section>
          </div>
          <div className="sticky bottom-0 flex gap-2.5 border-t border-ring bg-surface px-4 pt-3 pb-3.5">
            <button type="button" onClick={p.onPdf} className="h-12 flex-1 rounded-[12px] border border-ring-control bg-surface text-[15px] font-semibold">{t('previewPdf')}</button>
            <button type="button" onClick={() => setSheet(true)} className="h-12 flex-[1.4] rounded-[12px] bg-jade text-[15px] font-semibold text-fg-on-primary">{t('send')}</button>
          </div>
        </>
      )}
      {sheet && (
        <>
          <div aria-hidden className="fixed inset-0 z-40 bg-ink/30" onClick={() => setSheet(false)} />
          <div role="dialog" aria-label={t('sheetTitle', { number: p.number })} className="fixed inset-x-0 bottom-0 z-50 flex flex-col gap-3.5 rounded-t-[20px] bg-surface px-4 pt-2.5 pb-7">
            <span className="h-1 w-9 self-center rounded-[2px] bg-ring-control" />
            <span className="text-[18px] font-semibold">{t('sheetTitle', { number: p.number })}</span>
            <div className="flex flex-col gap-1"><span className="text-[12px] text-slate">{t('to')}</span>
              <span className={`flex min-h-11 items-center gap-2 rounded-[10px] px-2.5 ${RING}`}>
                <span className="inline-flex items-center gap-1.5 text-[13px] font-medium"><span className="inline-flex size-5 items-center justify-center rounded-full bg-status-offline-tint text-[9px] font-bold text-slate-strong">{initials(person.data?.label ?? '')}</span>{person.data?.label}</span>
                {record.data?.phone && <span className="ml-auto text-[12.5px] text-slate tabular-nums">{record.data.phone}</span>}
              </span></div>
            <div role="tablist" className="flex gap-0.5 rounded-[9px] bg-seg-track p-0.5">
              {(['whatsapp', 'email'] as const).map((c) => (
                <button key={c} type="button" role="tab" aria-selected={channel === c} onClick={() => setChannel(c)} className={`h-[38px] flex-1 rounded-[7px] text-[13px] ${channel === c ? 'bg-surface font-semibold text-ink shadow-[0_1px_2px_rgb(16_24_40/0.08)]' : 'font-medium text-slate-strong'}`}>{t(`channel.${c}`)}</button>
              ))}
            </div>
            <div className="flex flex-col gap-1.5 rounded-r-[10px] px-3 py-2.5 shadow-[inset_2px_0_0_var(--k-ring-control),inset_0_0_0_1px_var(--k-divider)]">
              <span className="text-[14px] leading-normal">{message}</span>
              <span className="flex h-9 items-center gap-2 rounded-[8px] px-2 text-[13px] shadow-[inset_0_0_0_1px_var(--k-divider)]"><PreviewIcon size={15} />{p.number}-v{p.version}.pdf</span>
            </div>
            <label className="flex items-center gap-2.5 text-[14px]">
              <input type="checkbox" role="switch" checked={sign} onChange={(e) => setSign(e.target.checked)} className="size-5 accent-[var(--k-jade)]" />{t('includeSign')}
            </label>
            <button type="button" disabled={p.sending} onClick={() => { p.onSend(channel, sign, message); setSheet(false); }} className="h-[50px] rounded-[12px] bg-jade text-[16px] font-semibold text-fg-on-primary disabled:opacity-60">{t(channel === 'whatsapp' ? 'sendWhatsapp' : 'sendEmail')}</button>
          </div>
        </>
      )}
    </div>
  );
}
