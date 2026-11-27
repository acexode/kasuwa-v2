'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Field, Input, Select, Skeleton } from '@kasuwa/ui';
import { useFormat } from '@/lib/preferences';
import { MarketingFrame } from './chrome';
import { useMk } from './hooks';

type Influence = { model: string; unattributedDeals: number; rows: { campaign: string; currencyCode: string; revenueMinor: string; influencedDeals: number; touches: number; contacts: number }[] };

export function AttributionPage() {
  const t = useTranslations('marketing');
  const f = useFormat();
  const [model, setModel] = useState('linear');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const qs = new URLSearchParams({ model, ...(from ? { from } : {}), ...(to ? { to } : {}) }).toString();
  const r = useMk<Influence>(`/marketing/attribution/influence?${qs}`);
  return (
    <MarketingFrame title={t('attribution.title')} section="attribution">
      <p className="text-sm text-fg-muted">{t('attribution.intro')}</p>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label={t('attribution.model')}>{(id) => <Select id={id} value={model} onValueChange={setModel} options={['first', 'last', 'linear'].map((m) => ({ value: m, label: t(`attribution.models.${m}`) }))} />}</Field>
        <Field label={t('attribution.from')}>{(id) => <Input id={id} type="date" value={from} onChange={(e) => setFrom(e.target.value)} />}</Field>
        <Field label={t('attribution.to')}>{(id) => <Input id={id} type="date" value={to} onChange={(e) => setTo(e.target.value)} />}</Field>
      </div>
      {r.isLoading ? <Skeleton className="h-24" /> : !r.data?.rows.length ? <p className="text-fg-muted">{t('attribution.empty')}</p> : (
        <table className="w-full text-left text-sm">
          <thead className="text-fg-muted"><tr><th className="py-1">{t('attribution.campaign')}</th><th>{t('attribution.revenue')}</th><th>{t('attribution.deals')}</th><th>{t('attribution.contacts')}</th><th>{t('attribution.touches')}</th></tr></thead>
          <tbody>
            {r.data.rows.map((x) => (
              <tr key={`${x.campaign}${x.currencyCode}`} className="border-t border-border">
                <td className="py-1 font-medium">{x.campaign}</td><td>{f.money({ amountMinor: x.revenueMinor, currencyCode: x.currencyCode })}</td><td>{x.influencedDeals}</td><td>{x.contacts}</td><td>{x.touches}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {!!r.data?.unattributedDeals && <p className="text-sm text-fg-muted">{t('attribution.unattributed', { count: r.data.unattributedDeals })}</p>}
    </MarketingFrame>
  );
}
