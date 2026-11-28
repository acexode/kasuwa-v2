'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Skeleton } from '@kasuwa/ui';
import { useFormat } from '@/lib/preferences';
import { plain, RING } from '@/features/quotes/design';
import { MarketingFrame } from './chrome';
import { useMk } from './hooks';

type Influence = { model: string; unattributedDeals: number; rows: { campaign: string; currencyCode: string; revenueMinor: string; influencedDeals: number; touches: number; contacts: number }[] };

const MODELS = ['first', 'last', 'linear'] as const;
const COLS = 'grid grid-cols-[minmax(0,1fr)_100px_100px_150px_100px] max-sm:grid-cols-[minmax(0,1fr)_70px_120px]';
const HEAD = 'flex h-9 items-center px-4 text-[12px] font-medium tracking-[0.06em] text-slate whitespace-nowrap';
const CELL = 'flex h-10 items-center justify-end px-4 text-[14px] tabular-nums whitespace-nowrap';

/** Credit by campaign under the chosen model. Channel grouping, cost and return are not recorded yet, so the table shows touches, deals and won revenue. */
export function AttributionPage() {
  const t = useTranslations('marketing');
  const f = useFormat();
  const [model, setModel] = useState<(typeof MODELS)[number]>('linear');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const qs = new URLSearchParams({ model, ...(from ? { from } : {}), ...(to ? { to } : {}) }).toString();
  const r = useMk<Influence>(`/marketing/attribution/influence?${qs}`);
  const rows = r.data?.rows ?? [];
  const currencies = new Set(rows.map((x) => x.currencyCode));
  const single = currencies.size === 1 ? [...currencies][0]! : null;
  const sum = (k: 'touches' | 'influencedDeals' | 'contacts') => rows.reduce((n, x) => n + x[k], 0);
  const won = rows.reduce((n, x) => n + BigInt(x.revenueMinor), 0n);
  const picker = (
    <div role="radiogroup" aria-label={t('attribution.model')} className="inline-flex gap-0.5 rounded-[9px] bg-seg-track p-0.5">
      {MODELS.map((m) => (
        <button key={m} type="button" role="radio" aria-checked={model === m} onClick={() => setModel(m)} className={`h-8 rounded-[7px] px-4 text-[13px] ${model === m ? 'bg-surface font-semibold text-ink shadow-[0_1px_2px_rgb(16_24_40/0.08)]' : 'font-medium text-slate-strong'}`}>{t(`attribution.models.${m}`)}</button>
      ))}
    </div>
  );
  return (
    <MarketingFrame title={t('attribution.title')} section="attribution" actions={picker} summary={t('attribution.intro')}>
      <div className="flex flex-wrap items-center gap-3 text-[13px] text-slate">
        <label className="inline-flex items-center gap-2">{t('attribution.from')}<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={`h-8 rounded-[8px] bg-transparent px-2 text-ink outline-none ${RING}`} /></label>
        <label className="inline-flex items-center gap-2">{t('attribution.to')}<input type="date" value={to} onChange={(e) => setTo(e.target.value)} className={`h-8 rounded-[8px] bg-transparent px-2 text-ink outline-none ${RING}`} /></label>
      </div>
      {r.isLoading ? <Skeleton className="h-24" /> : !rows.length ? <p className="text-slate">{t('attribution.empty')}</p> : (
        <div role="table" className="overflow-x-auto rounded-[14px] shadow-[0_0_0_1px_var(--k-ring)]">
          <div role="row" className={`${COLS} border-b border-ring bg-surface-sunken`}>
            <span className={HEAD}>{t('attribution.campaign').toUpperCase()}</span>
            <span className={`${HEAD} justify-end`}>{t('attribution.touches').toUpperCase()}</span>
            <span className={`${HEAD} justify-end max-sm:hidden`}>{t('attribution.deals').toUpperCase()}</span>
            <span className={`${HEAD} justify-end`}>{t('attribution.revenue').toUpperCase()}</span>
            <span className={`${HEAD} justify-end max-sm:hidden`}>{t('attribution.contacts').toUpperCase()}</span>
          </div>
          {rows.map((x) => (
            <div key={`${x.campaign}${x.currencyCode}`} role="row" className={`${COLS} border-b border-divider`}>
              <span className="flex h-10 items-center px-4 text-[14px] font-medium">{x.campaign}</span>
              <span className={CELL}>{x.touches.toLocaleString()}</span>
              <span className={`${CELL} max-sm:hidden`}>{x.influencedDeals.toLocaleString()}</span>
              <span className={CELL}>{f.money({ amountMinor: x.revenueMinor, currencyCode: x.currencyCode })}</span>
              <span className={`${CELL} max-sm:hidden`}>{x.contacts.toLocaleString()}</span>
            </div>
          ))}
          <div role="row" className={`${COLS} border-t border-ink font-semibold`}>
            <span className="flex h-11 items-center px-4 text-[14px]">{t('attribution.all')}</span>
            <span className={`${CELL} !h-11`}>{sum('touches').toLocaleString()}</span>
            <span className={`${CELL} !h-11 max-sm:hidden`}>{sum('influencedDeals').toLocaleString()}</span>
            <span className={`${CELL} !h-11`}>{single ? plain(won.toString()) : '—'}</span>
            <span className={`${CELL} !h-11 max-sm:hidden`}>{sum('contacts').toLocaleString()}</span>
          </div>
        </div>
      )}
      {!!r.data?.unattributedDeals && <p className="m-0 text-[13px] text-slate">{t('attribution.unattributed', { count: r.data.unattributedDeals })}</p>}
    </MarketingFrame>
  );
}
