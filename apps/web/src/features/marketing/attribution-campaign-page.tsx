'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Fragment, useState } from 'react';
import { CalendarIcon, ChevronRightIcon, Skeleton, SparklesIcon, cn } from '@kasuwa/ui';
import { getTenant } from '@/lib/api';
import { useFormat } from '@/lib/preferences';
import { shortDay } from '@/features/relay/detail-ui';
import { BodyRow, Crumbs, FilterChip, HeadRow, RelayPage, Surface, relBtn } from '@/features/relay/relay-ui';
import { useMk } from './hooks';
import { MarketingNav } from './marketing-nav';
import { compactMoney } from './mkt-b-ui';
import { MODEL_KEYS, PERIOD_KEYS, TypeChip, campaignHref, moneyText, periodArgs, type Credits, type ModelKey, type PeriodKey } from './mkt-c-ui';
import { typeLabelKey } from './attribution-page';

type Detail = {
  key: string; kind: string; refId: string; name: string; channel: string; firstTouchAt: string | null; currencyCode: string; period: { key: PeriodKey };
  contacts: number; touches: number; costMinor: number; dealsTouched: number; credit: Credits; started: number; closed: number; middle: number;
  deals: { id: string; name: string; contact: string; valueMinor: string; wonAt: string; path: { label: string; mine: boolean }[]; credit: Credits; position: string }[];
};

const COLS = 'minmax(0,1.1fr) minmax(0,2fr) 120px 120px 104px';
const SHOWN = 10;
const chip = 'inline-flex h-6 items-center rounded-[6px] px-2 text-[12px] font-medium';

export function AttributionCampaignPage({ keyParam }: { keyParam: string }) {
  const t = useTranslations('mktC');
  const a = useTranslations('mktC.attr');
  const c = useTranslations('mktC.camp');
  const f = useFormat();
  const tenant = getTenant();
  const key = decodeURIComponent(keyParam);
  const [period, setPeriod] = useState<PeriodKey>('q0');
  const [model, setModel] = useState<ModelKey>('linear');
  const q = useMk<Detail>(`/marketing/attribution/campaigns/${encodeURIComponent(key)}?period=${period}`);
  const r = q.data;
  const cur = r?.currencyCode ?? 'NGN';
  const compact = (minor: number | string) => compactMoney(minor, cur, f.locale);
  const periodLabel = (k: PeriodKey) => a(`periods.${k}`, k === 'q0' || k === 'q1' ? periodArgs(k) : {});
  const head = (
    <RelayPage>
      <MarketingNav current="attribution" />
      {q.isError ? <p className="m-0 text-md text-slate">{c('notFound')}</p> : <Skeleton className="h-64" />}
    </RelayPage>
  );
  if (!r) return head;
  const href = campaignHref(r.kind, r.refId);
  const total = r.dealsTouched;
  const sub: Record<ModelKey, string> = { first: c('firstSub', { n: r.started, total }), last: c('lastSub', { n: r.closed }), linear: c('linearSub'), u_shaped: c('u_shapedSub') };
  const gap = !total ? null : r.middle >= Math.max(r.started, r.closed) ? c('gapMiddle', { name: r.name, middle: r.middle, total }) : r.started > r.closed ? c('gapOpens', { name: r.name, started: r.started, total }) : c('gapCloses', { name: r.name, closed: r.closed, total });
  const shown = r.deals.slice(0, SHOWN);

  return (
    <RelayPage>
      <MarketingNav current="attribution" />
      <header className="flex flex-wrap items-start gap-4">
        <div className="flex min-w-0 flex-[1_1_320px] flex-col gap-1.5">
          <Crumbs items={[{ label: t('marketing'), href: `/${tenant}/marketing` }, { label: c('crumb'), href: `/${tenant}/marketing/attribution` }, r.name]} />
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="m-0 text-2xl leading-[1.25] font-semibold tracking-[-0.02em]">{r.name}</h1>
            <TypeChip>{t(typeLabelKey(r) as never)}</TypeChip>
          </div>
          <span className="text-md text-slate tabular-nums">{c('subtitle', { since: r.firstTouchAt ? c('since', { date: shortDay(r.firstTouchAt, f.locale, f.timeZone) }) : '', contacts: f.number(r.contacts), deals: f.number(total), cost: moneyText(r.costMinor, cur, f.locale, true) })}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <FilterChip label={a('period')} prefix={false} icon={<CalendarIcon size={14} aria-hidden />} value={period} onChange={(v) => v && setPeriod(v as PeriodKey)} options={PERIOD_KEYS.map((k) => ({ value: k, label: periodLabel(k) }))} />
          {href && <Link href={`/${tenant}${href}`} className={cn(relBtn, 'no-underline')}>{c(`open.${r.kind}` as never)}</Link>}
        </div>
      </header>

      <div className="flex gap-3 max-lg:flex-wrap">
        {MODEL_KEYS.map((m) => {
          const on = m === model;
          return (
            <button key={m} type="button" aria-pressed={on} onClick={() => setModel(m)} className={cn('flex min-w-0 flex-1 flex-col items-start gap-1 rounded-[12px] px-5 py-4 text-left outline-none focus-visible:ring-2 focus-visible:ring-focus max-lg:min-w-[calc(50%-6px)]', on ? 'bg-jade-tint shadow-[inset_0_0_0_2px_var(--k-jade)]' : 'bg-surface shadow-[0_0_0_1px_var(--k-ring)]')}>
              <span className={cn('text-[12px] font-semibold tracking-[0.06em] uppercase', on ? 'text-jade-text' : 'text-slate')}>{c(m)}</span>
              <span className="text-2xl font-semibold tabular-nums">{compact(r.credit[m])}</span>
              <span className="text-[12px] text-slate">{sub[m]}</span>
            </button>
          );
        })}
      </div>

      {gap && (
        <div className="flex gap-3 rounded-[12px] bg-surface-sunken px-4 py-3 text-[13px] leading-normal text-slate-strong">
          <SparklesIcon size={16} className="mt-0.5 flex-none" aria-hidden />
          <span><span className="font-semibold text-ink">{c('why')}</span> {gap}</span>
        </div>
      )}

      <section className="flex min-w-0 flex-col gap-3 rounded-card bg-surface p-5 shadow-[0_0_0_1px_var(--k-ring)]">
        <div className="flex items-baseline justify-between gap-3"><span className="text-lg font-semibold">{c('deals')}</span><span className="text-[13px] text-slate">{c('shown', { shown: shown.length, total })}</span></div>
        <Surface className="overflow-x-auto">
          <div style={{ minWidth: 860 }}>
            <HeadRow cols={COLS}><span>{c('cols.deal')}</span><span>{c('cols.path')}</span><span className="text-right">{c('cols.value')}</span><span className="text-right">{c('cols.credited')}</span><span>{c('cols.won')}</span></HeadRow>
            {shown.length === 0 ? <p className="m-0 px-4 py-8 text-center text-md text-slate">{c('empty')}</p> : shown.map((d) => (
              <BodyRow key={d.id} cols={COLS} min={60}>
                <span className="flex min-w-0 flex-col"><span className="truncate font-semibold">{d.name}</span><span className="truncate text-[12px] text-slate">{d.contact}</span></span>
                <span className="flex flex-wrap items-center gap-1">
                  {d.path.map((s, i) => (
                    <Fragment key={i}>
                      {i > 0 && <ChevronRightIcon size={12} className="text-text-disabled" aria-hidden />}
                      <span className={cn(chip, s.mine ? 'bg-jade-tint text-jade-text shadow-[inset_0_0_0_1px_var(--k-jade)]' : 'bg-surface-sunken text-slate-strong')}>{s.mine ? s.label : t(`step.${s.label}` as never)}</span>
                    </Fragment>
                  ))}
                </span>
                <span className="text-right font-semibold tabular-nums">{compact(d.valueMinor)}</span>
                <span className="text-right font-semibold tabular-nums">{compact(d.credit[model])}</span>
                <span className="text-[13px] text-slate">{shortDay(d.wonAt, f.locale, f.timeZone)}</span>
              </BodyRow>
            ))}
          </div>
        </Surface>
      </section>
    </RelayPage>
  );
}
