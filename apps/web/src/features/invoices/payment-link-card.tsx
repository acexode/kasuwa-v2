'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { CheckIcon, CloseIcon, ConversationsIcon, KbdChip, Select } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { useFormat } from '@/lib/preferences';
import { notify } from '@/shell/notify';
import { useCommerceAction, type Money } from '@/features/catalog/commerce';
import { DButton, dayDate, RING } from '@/features/quotes/design';

export type LinkInvoice = { id: string; invoiceNumber: string | null; currency: string; dueDate: string | null; balanceDue: Money | null };
type PayLink = { id: string; url: string; reference: string; provider: string; amount: Money };

/** The in-page payment link composer: create the link, then share it on WhatsApp or by email. */
export function PaymentLinkCard({ invoice, contactName, workspace, onClose }: { invoice: LinkInvoice; contactName: string; workspace: string; onClose: () => void }) {
  const t = useTranslations('invoices');
  const f = useFormat();
  const locale = useLocale();
  const balance = invoice.balanceDue ?? { amountMinor: '0', currencyCode: invoice.currency };
  const [provider, setProvider] = useState('');
  const [made, setMade] = useState<PayLink | null>(null);
  const create = useCommerceAction(() => api.post<{ data: PayLink }>('/payment-links', { invoiceId: invoice.id, provider: provider || undefined, amountMinor: balance.amountMinor }), { onDone: (r) => setMade(r.data) });
  const money = f.money(made?.amount ?? balance);
  const url = made?.url.replace(/^https?:\/\//, '') ?? '';
  const message = made ? t('ui.message', { name: contactName.split(' ')[0] ?? contactName, number: invoice.invoiceNumber ?? '', workspace, amount: money, date: invoice.dueDate ? new Date(invoice.dueDate).toLocaleDateString(locale, { day: 'numeric', month: 'short' }) : '', url }) : '';
  const copy = async () => {
    try { await navigator.clipboard.writeText(made?.url ?? ''); notify.success(t('ui.copied')); } catch { notify.error(new Error(t('ui.copyFailed'))); }
  };
  return (
    <section aria-label={t('actions.paymentLink')} className="flex flex-col gap-3 rounded-[12px] p-4 shadow-[inset_0_0_0_1.5px_var(--k-jade)]">
      <div className="flex items-center gap-2">
        <span className="text-[14px] font-semibold">{t('actions.paymentLink')}</span>
        {made && <span className="text-[12.5px] text-slate">{t('ui.createdNow', { provider: made.provider })}</span>}
        <button type="button" aria-label={t('link.close')} onClick={onClose} className="ml-auto flex size-7 items-center justify-center text-slate"><CloseIcon size={13} /></button>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div className="flex flex-col gap-1"><span className="text-[12px] font-medium text-slate">{t('link.amount')}</span><span className={`flex h-[34px] items-center rounded-[8px] px-2.5 text-[14px] ${RING}`}><span className="font-semibold tabular-nums">{money}</span><span className="ml-auto text-[12px] text-slate">{t('ui.fullBalance')}</span></span></div>
        <div className="flex flex-col gap-1"><span className="text-[12px] font-medium text-slate">{t('ui.expires')}</span><span className={`flex h-[34px] items-center rounded-[8px] px-2.5 text-[14px] ${RING}`}>{invoice.dueDate ? t('ui.expiresWith', { date: dayDate(invoice.dueDate, locale, { year: false }) }) : t('ui.noExpiry')}</span></div>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="mr-1 text-[12px] text-slate">{t('ui.canPayBy')}</span>
        {(['card', 'transfer', 'ussd', 'momo'] as const).map((k) => {
          const on = k !== 'momo';
          return (
            <span key={k} className={`inline-flex h-[26px] items-center gap-1.5 rounded-[6px] px-2 text-[12.5px] font-medium ${on ? 'bg-jade-tint shadow-[inset_0_0_0_1px_var(--k-jade)]' : `bg-surface ${RING}`}`}>
              {on && <CheckIcon size={11} />}{t(`ui.method.${k}`)}
            </span>
          );
        })}
      </div>
      {made ? (
        <>
          <div className="flex h-[38px] items-center gap-2 rounded-[8px] bg-surface-sunken pr-1.5 pl-3 shadow-[inset_0_0_0_1px_var(--k-divider)]">
            <span className="font-mono text-[13px]">{url}</span><span className="flex-1" />
            <DButton variant="secondary" className="!h-7" onClick={() => void copy()}>{t('ui.copy')}</DButton>
          </div>
          <div className="flex flex-col gap-1.5 rounded-r-[8px] bg-surface py-2.5 pr-3 pl-3 shadow-[inset_2px_0_0_var(--k-ring-control)]">
            <span className="flex items-center gap-1.5 text-[12px] text-slate"><ConversationsIcon size={13} />{t('ui.whatsappTo', { name: contactName })}</span>
            <span className="text-[13.5px] leading-[1.55]">{message}</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-[12.5px] text-slate">{t('ui.autoMatch')}</span><span className="flex-1" />
            <DButton variant="secondary" onClick={() => { window.location.href = `mailto:?subject=${encodeURIComponent(invoice.invoiceNumber ?? '')}&body=${encodeURIComponent(message)}`; }}>{t('ui.sendEmail')}</DButton>
            <button type="button" onClick={() => window.open(`https://wa.me/?text=${encodeURIComponent(message)}`, '_blank', 'noopener')} className="inline-flex h-8 items-center gap-2 rounded-[10px] bg-ink px-3 text-[13.5px] font-semibold whitespace-nowrap text-surface">{t('ui.shareWhatsapp')}<KbdChip tone="onPrimary">⌘↵</KbdChip></button>
          </div>
        </>
      ) : (
        <div className="flex items-center gap-2">
          <span className="text-[12.5px] text-slate">{t('ui.autoMatch')}</span><span className="flex-1" />
          <Select aria-label={t('link.provider')} className="!h-8 min-w-44" value={provider} placeholder={t('link.defaultProvider')} onValueChange={setProvider} options={['log', 'paystack', 'flutterwave'].map((p) => ({ value: p, label: t(`link.providers.${p}`) }))} />
          <button type="button" disabled={create.isPending} onClick={() => create.mutate(undefined)} className="inline-flex h-8 items-center gap-2 rounded-[10px] bg-jade px-3 text-[13.5px] font-semibold whitespace-nowrap text-fg-on-primary shadow-[inset_0_1px_0_rgb(255_255_255/0.18)] disabled:bg-surface-sunken disabled:text-text-disabled">{t('link.create')}</button>
        </div>
      )}
    </section>
  );
}
