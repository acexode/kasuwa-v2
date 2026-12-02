'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Select, Sheet } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { relBtn, relPrimary } from '@/features/relay/relay-ui';
import { useCommerceAction, useCommerceGet, useRecords, type Row } from '@/features/catalog/commerce';
import { daysOf, TermsField, termsBody, termsFromDays, type Terms } from '@/features/invoices/payment-terms';

type Opp = Row & { name: string };

const fieldBox = 'flex h-10 items-center rounded-[10px] bg-surface px-3 text-md shadow-[inset_0_0_0_1px_var(--k-ring-control)] focus-within:shadow-[inset_0_0_0_2px_var(--k-focus)]';
const labelCls = 'text-[13px] font-medium';

/** New quote side panel: a name, or a deal whose products and customer are copied in. The quote opens in the builder as a draft. */
export function NewQuotePanel({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const t = useTranslations('quoteDoc');
  const opps = useRecords<Opp>('opportunity', { sort: 'name:asc' });
  const [name, setName] = useState('');
  const [oppId, setOppId] = useState('');
  const [po, setPo] = useState('');
  const [terms, setTerms] = useState<Terms | null>(null);
  const settings = useCommerceGet<{ paymentTermsDays?: number }>('/commerce/settings');
  const chosen = terms ?? termsFromDays(settings.data?.paymentTermsDays);
  const extra = { poNumber: po.trim() || undefined, ...termsBody(chosen) };
  const create = useCommerceAction(
    () => (oppId ? api.post<{ data: Row }>(`/quotes/from-opportunity/${oppId}`, { ...(name ? { name } : {}), ...extra }) : api.post<{ data: Row }>('/records/quote', { name, ...extra })),
    { onDone: (r) => window.location.assign(`/${getTenant()}/quotes/${r.data.id}`) },
  );
  return (
    <Sheet
      open={open}
      onOpenChange={(o) => { if (!o) { setName(''); setOppId(''); setPo(''); setTerms(null); } onOpenChange(o); }}
      title={t('panel.title')}
      subtitle={t('panel.subtitle')}
      closeLabel={t('panel.close')}
      className="!max-w-[480px]"
      footer={
        <>
          <button type="button" className={relBtn} onClick={() => onOpenChange(false)}>{t('panel.cancel')}</button>
          <button type="button" className={relPrimary} disabled={(!name.trim() && !oppId) || daysOf(chosen) === null || create.isPending} onClick={() => create.mutate(undefined)}>{t('panel.create')}</button>
        </>
      }
    >
      <div className="flex flex-col gap-5 px-6 py-5">
        <div className="flex flex-col gap-1">
          <span className={labelCls}>{t('panel.deal')}</span>
          <Select aria-label={t('panel.deal')} value={oppId} placeholder={t('panel.noDeal')} onValueChange={setOppId} options={(opps.data ?? []).map((o) => ({ value: o.id, label: o.name }))} />
          <span className="text-[12px] text-slate">{t('panel.dealHint')}</span>
        </div>
        <label className="flex flex-col gap-1">
          <span className={labelCls}>{t('panel.name')}</span>
          <span className={fieldBox}><input value={name} onChange={(e) => setName(e.target.value)} className="min-w-0 flex-1 bg-transparent text-ink outline-none focus-visible:ring-2 focus-visible:ring-focus" /></span>
        </label>
        <div className="flex gap-3">
          <TermsField value={chosen} onChange={setTerms} label={t('panel.terms')} />
          <label className="flex w-[160px] flex-col gap-1"><span className={labelCls}>{t('panel.po')}</span><span className={fieldBox}><input value={po} maxLength={60} onChange={(e) => setPo(e.target.value)} className="min-w-0 flex-1 bg-transparent font-mono text-ink outline-none focus-visible:ring-2 focus-visible:ring-focus" /></span></label>
        </div>
      </div>
    </Sheet>
  );
}
