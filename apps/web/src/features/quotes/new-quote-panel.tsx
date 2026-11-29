'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Select, Sheet } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { relBtn, relPrimary } from '@/features/relay/relay-ui';
import { useCommerceAction, useRecords, type Row } from '@/features/catalog/commerce';

type Opp = Row & { name: string };

const fieldBox = 'flex h-10 items-center rounded-[10px] bg-surface px-3 text-md shadow-[inset_0_0_0_1px_var(--k-ring-control)] focus-within:shadow-[inset_0_0_0_2px_var(--k-focus)]';
const labelCls = 'text-[13px] font-medium';

/** New quote side panel: a name, or a deal whose products and customer are copied in. The quote opens in the builder as a draft. */
export function NewQuotePanel({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const t = useTranslations('quoteDoc');
  const opps = useRecords<Opp>('opportunity', { sort: 'name:asc' });
  const [name, setName] = useState('');
  const [oppId, setOppId] = useState('');
  const create = useCommerceAction(
    () => (oppId ? api.post<{ data: Row }>(`/quotes/from-opportunity/${oppId}`, name ? { name } : {}) : api.post<{ data: Row }>('/records/quote', { name })),
    { onDone: (r) => window.location.assign(`/${getTenant()}/quotes/${r.data.id}`) },
  );
  return (
    <Sheet
      open={open}
      onOpenChange={(o) => { if (!o) { setName(''); setOppId(''); } onOpenChange(o); }}
      title={t('panel.title')}
      subtitle={t('panel.subtitle')}
      closeLabel={t('panel.close')}
      className="!max-w-[480px]"
      footer={
        <>
          <button type="button" className={relBtn} onClick={() => onOpenChange(false)}>{t('panel.cancel')}</button>
          <button type="button" className={relPrimary} disabled={(!name.trim() && !oppId) || create.isPending} onClick={() => create.mutate(undefined)}>{t('panel.create')}</button>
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
          <span className={fieldBox}><input value={name} onChange={(e) => setName(e.target.value)} className="min-w-0 flex-1 bg-transparent text-ink outline-none" /></span>
        </label>
      </div>
    </Sheet>
  );
}
