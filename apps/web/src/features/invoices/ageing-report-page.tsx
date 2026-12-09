'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Banner, Button, EmptyState, SkeletonRows } from '@kasuwa/ui';
import { useFormat } from '@/lib/preferences';
import { BodyRow, Crumbs, HeadRow, RelayHeader, RelayPage, StatCards, Surface, monoCls, relBtn } from '@/features/relay/relay-ui';
import { YouInput } from '@/features/settings/you-ui';
import { AGEING_BUCKETS, type AgeingReport } from './ageing.fixtures';
import { useAgeing } from './use-ageing';

const COLS = 'minmax(0,1.5fr) 56px repeat(5,minmax(96px,1fr)) minmax(112px,1fr)';
const isoDay = (d: Date) => d.toISOString().slice(0, 10);

/** Invoice ageing: what each customer owes, by how late it is, as of a chosen day. Money is never added across currencies. */
export function AgeingReportPage() {
  const t = useTranslations('w24a.ageing');
  const ti = useTranslations('invoiceDoc');
  const f = useFormat();
  const { tenant } = useParams<{ tenant: string }>();
  const [asOf, setAsOf] = useState(isoDay(new Date()));
  const q = useAgeing(asOf);
  const r: AgeingReport | undefined = q.data;
  const currencies = r ? Object.keys(r.totals) : [];
  const sumOf = (c: string, keys: readonly (typeof AGEING_BUCKETS)[number][]) => keys.reduce((s, k) => s + BigInt(r?.totals[c]?.[k] ?? '0'), 0n);
  // The headline tiles use the currency with the most owed; the table lists the rest.
  const main = [...currencies].sort((a, b) => Number(sumOf(b, AGEING_BUCKETS) - sumOf(a, AGEING_BUCKETS)))[0];
  const money = (minor: string | bigint, currencyCode: string) => f.money({ amountMinor: String(minor), currencyCode });
  const name = (id: string | null) => (id ? r?.companyNames[id] ?? id : t('noCustomer'));

  return (
    <RelayPage>
      <Crumbs items={[ti('crumb'), { label: ti('title'), href: `/${tenant}/invoices` }, t('title')]} />
      <RelayHeader
        title={t('title')}
        subtitle={r ? t('subtitle', { date: f.date(r.asOf, 'long') }) : ' '}
        actions={
          <>
            <label className="flex items-center gap-2 text-[13px] text-slate-strong">
              {t('asOf')}
              <YouInput type="date" className="!h-9 !w-40" value={asOf} max={isoDay(new Date(Date.now() + 366 * 86_400_000))} onChange={(e) => e.target.value && setAsOf(e.target.value)} />
            </label>
            <Link href={`/${tenant}/invoices`} className={`${relBtn} no-underline`}>{t('back')}</Link>
          </>
        }
      />
      {q.isError ? <Banner tone="danger" action={<Button size="sm" onClick={() => void q.refetch()}>{t('retry')}</Button>}>{t('loadFailed')}</Banner> : null}
      {main ? (
        <StatCards items={[
          { key: 'owed', label: t('stat.owed'), value: money(sumOf(main, AGEING_BUCKETS), main), sub: t('stat.owedSub', { count: r!.rows.filter((x) => x.currency === main).length }) },
          { key: 'cur', label: t('stat.current'), value: money(sumOf(main, ['CURRENT']), main), sub: t('stat.currentSub') },
          { key: 'late', label: t('stat.late'), value: money(sumOf(main, ['D1_30', 'D31_60']), main), attention: sumOf(main, ['D1_30', 'D31_60']) > 0n, sub: t('stat.lateSub') },
          { key: 'old', label: t('stat.old'), value: money(sumOf(main, ['D61_90', 'D90_PLUS']), main), attention: sumOf(main, ['D61_90', 'D90_PLUS']) > 0n, sub: t('stat.oldSub') },
        ]} />
      ) : null}
      <Surface>
        {q.isPending ? <div className="p-4"><SkeletonRows count={5} /></div> : !r || r.rows.length === 0 ? (
          <EmptyState title={t('emptyTitle')} description={t('emptyHint')} />
        ) : (
          <div className="overflow-x-auto"><div className="min-w-[960px]" role="table" aria-label={t('title')}>
            <HeadRow cols={COLS}>
              <span>{t('colCustomer')}</span><span>{t('colCurrency')}</span>
              {AGEING_BUCKETS.map((k) => <span key={k} className="text-right">{ti(`ageing.${k}`)}</span>)}
              <span className="text-right">{t('colTotal')}</span>
            </HeadRow>
            {r.rows.map((x) => (
              <BodyRow key={`${x.companyId}-${x.currency}`} cols={COLS} min={52}>
                <span className="truncate font-semibold">{name(x.companyId)}</span>
                <span className={`${monoCls} text-slate-strong`}>{x.currency}</span>
                {AGEING_BUCKETS.map((k) => (
                  <span key={k} className={`text-right tabular-nums ${x.buckets[k] === '0' ? 'text-text-disabled' : k === 'D90_PLUS' || k === 'D61_90' ? 'font-medium text-status-critical-text' : ''}`}>{x.buckets[k] === '0' ? '—' : money(x.buckets[k], x.currency)}</span>
                ))}
                <span className="text-right font-semibold tabular-nums">{money(x.totalMinor, x.currency)}</span>
              </BodyRow>
            ))}
            {Object.entries(r.totals).map(([c, tot]) => (
              <BodyRow key={`t-${c}`} cols={COLS} min={52} className="bg-surface-sunken font-semibold">
                <span>{t('totalFor')}</span><span className={`${monoCls} text-slate-strong`}>{c}</span>
                {AGEING_BUCKETS.map((k) => <span key={k} className="text-right tabular-nums">{money(tot[k], c)}</span>)}
                <span className="text-right tabular-nums">{money(sumOf(c, AGEING_BUCKETS), c)}</span>
              </BodyRow>
            ))}
          </div></div>
        )}
      </Surface>
      {currencies.length > 1 ? <p className="m-0 text-[13px] text-slate">{t('multiCurrency', { currency: main ?? '' })}</p> : null}
    </RelayPage>
  );
}
