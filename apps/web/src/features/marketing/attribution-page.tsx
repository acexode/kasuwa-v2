'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Fragment, useState } from 'react';
import { Button, CalendarIcon, ChevronRightIcon, DatePicker, Field, Input, Sheet, Skeleton, WarningIcon, cn } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { useFormat } from '@/lib/preferences';
import { BodyRow, FilterChip, HeadRow, RelayHeader, RelayPage, Seg, StatCards, Surface, relBtn } from '@/features/relay/relay-ui';
import { SideCard } from '@/features/relay/relay-ui';
import { useMk, useMkAction } from './hooks';
import { MarketingNav } from './marketing-nav';
import { compactMoney } from './mkt-b-ui';
import { Bar, CHANNEL_ICON, MODEL_KEYS, PERIOD_KEYS, TypeChip, moneyText, periodArgs, type Credits, type ModelKey, type PeriodKey } from './mkt-c-ui';

type Campaign = { key: string; kind: string; refId: string; name: string; channel: string; contacts: number; touches: number; dealsWon: number; credit: Credits; costMinor: number };
type Channel = { channel: string; credit: Credits; deals: number; contacts: number; touches: number; costMinor: number; opps: Credits; pipeline: Credits };
export type Report = {
  period: { key: PeriodKey; from: string; to: string }; currencyCode: string;
  totals: { wonMinor: number; wonDeals: number; touchedMinor: number; touchedDeals: number; untouchedMinor: number; untouchedDeals: number; spendMinor: number; otherCurrencyDeals: number; unpricedMessages: number; foreignCosts: number };
  campaigns: Campaign[]; channels: Channel[]; typicalPath: string[]; eventEffect: { daysFaster: number; sizeRatio: number } | null;
  modelShare: { channel: string; first: number | null; last: number | null; linear: number | null; u_shaped: number | null } | null;
};

const COLS = 'minmax(0,1.4fr) 104px 96px 96px minmax(0,1.2fr) 112px 88px';
const DETAIL_COLS = 'minmax(0,1.6fr) 88px 88px 72px 136px 136px 128px 80px';

/** Channel a campaign's type chip reads as: sends show their channel, everything else its kind. */
export const typeLabelKey = (c: { kind: string; channel: string }): string => (c.kind === 'broadcast' || c.kind === 'abtest' ? `channel.${c.channel}` : `kind.${c.kind}`);

export const returnText = (credit: number, cost: number): string => {
  if (!cost) return '—';
  const x = credit / cost;
  return `${(x >= 10 ? Math.round(x) : Math.round(x * 10) / 10).toLocaleString('en-US')}×`;
};

function AddCost({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const n = useTranslations('mktC.attr.costs');
  const f = useFormat();
  const [v, setV] = useState({ label: '', amount: '', date: new Date().toISOString().slice(0, 10) });
  const save = useMkAction(() => api.post('/marketing/attribution/costs', { refType: 'other', label: v.label.trim(), amountMinor: String(Math.round(Number(v.amount) * 100)), incurredOn: v.date }), { success: n('saved'), onDone: () => { onOpenChange(false); setV({ ...v, label: '', amount: '' }); } });
  return (
    <Sheet open={open} onOpenChange={onOpenChange} title={n('title')} subtitle={n('subtitle')}
      footer={<div className="flex justify-end gap-2 px-6 py-4"><Button variant="ghost" onClick={() => onOpenChange(false)}>{n('cancel')}</Button><Button variant="primary" disabled={!v.label.trim() || !(Number(v.amount) > 0) || save.isPending} onClick={() => save.mutate(undefined)}>{n('save')}</Button></div>}>
      <div className="flex flex-col gap-4 p-6">
        <Field label={n('label')}>{(id) => <Input id={id} autoFocus value={v.label} onChange={(e) => setV({ ...v, label: e.target.value })} />}</Field>
        <Field label={n('amount')}>{(id) => <Input id={id} type="number" min={0} step="0.01" value={v.amount} onChange={(e) => setV({ ...v, amount: e.target.value })} />}</Field>
        <Field label={n('date')}>{(id) => <DatePicker id={id} value={v.date || null} onValueChange={(d) => setV({ ...v, date: d ?? '' })} locale={f.locale} weekStartsOn={f.weekStartsOn} placeholder={n('date')} />}</Field>
      </div>
    </Sheet>
  );
}

export function AttributionPage() {
  const t = useTranslations('mktC');
  const a = useTranslations('mktC.attr');
  const f = useFormat();
  const tenant = getTenant();
  const [model, setModel] = useState<ModelKey>('linear');
  const [period, setPeriod] = useState<PeriodKey>('q0');
  const params = useSearchParams();
  const [view, setView] = useState<'summary' | 'channels'>(params?.get('view') === 'channels' ? 'channels' : 'summary');
  const [costing, setCosting] = useState(false);
  const q = useMk<Report>(`/marketing/attribution/overview?period=${period}`);
  const r = q.data;
  const cur = r?.currencyCode ?? 'NGN';
  const compact = (minor: number) => compactMoney(minor, cur, f.locale);
  const full = (minor: number) => moneyText(minor, cur, f.locale, true);
  const chName = (c: string) => t(`channel.${c}` as never);
  const periodLabel = (k: PeriodKey) => a(`periods.${k}`, k === 'q0' || k === 'q1' ? periodArgs(k) : {});
  const tot = r?.totals;
  const touchedPct = tot && tot.wonMinor ? Math.round((tot.touchedMinor / tot.wonMinor) * 100) : 0;
  const campaigns = (r?.campaigns ?? []).filter((c) => c.credit[model] > 0 || c.contacts > 0);
  const maxCredit = Math.max(1, ...campaigns.map((c) => c.credit[model]));
  const channels = [...(r?.channels ?? [])].sort((x, y) => y.credit[model] - x.credit[model]);
  const maxChannel = Math.max(1, ...channels.map((c) => c.credit[model]));
  const modelName = t(`attr.models.${model}` as never);
  const sumC = (k: 'contacts' | 'touches' | 'costMinor') => channels.reduce((n, c) => n + c[k], 0);
  const sumM = (k: 'opps' | 'pipeline') => channels.reduce((n, c) => n + c[k][model], 0);
  const won = channels.reduce((n, c) => n + c.credit[model], 0);

  const actions = (
    <>
      <Seg<ModelKey> label={a('modelLabel')} size={32} value={model} onChange={setModel} options={MODEL_KEYS.map((m) => ({ value: m, label: a(`models.${m}`) }))} />
      <FilterChip label={a('period')} prefix={false} icon={<CalendarIcon size={14} aria-hidden />} value={period} onChange={(v) => v && setPeriod(v as PeriodKey)} options={PERIOD_KEYS.map((k) => ({ value: k, label: periodLabel(k) }))} />
    </>
  );

  return (
    <RelayPage>
      <MarketingNav current="attribution" />
      <RelayHeader title={a('title')} subtitle={a('subtitle')} actions={actions} />
      <StatCards items={[
        { key: 'won', label: a('kpi.won'), value: compact(tot?.wonMinor ?? 0), sub: a('kpi.wonSub', { count: tot?.wonDeals ?? 0, when: a(`wonWhen.${period}`) }) },
        { key: 'touched', label: a('kpi.touched'), value: compact(tot?.touchedMinor ?? 0), sub: a('kpi.touchedSub', { pct: touchedPct, n: tot?.touchedDeals ?? 0, total: tot?.wonDeals ?? 0 }) },
        { key: 'spend', label: a('kpi.spend'), value: full(tot?.spendMinor ?? 0), sub: a('kpi.spendSub') },
        { key: 'return', label: a('kpi.return'), value: tot?.spendMinor ? a('kpi.returnValue', { x: returnText(tot.touchedMinor, tot.spendMinor).replace('×', '') }) : '—', sub: tot?.spendMinor ? a('kpi.returnSub', { model: modelName }) : a('kpi.returnNone') },
      ]} />
      {!!tot?.untouchedDeals && (
        <div className="flex items-center gap-3 rounded-[12px] bg-champagne-tint px-4 py-3 text-[13px] leading-normal shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--k-champagne)_35%,transparent)]">
          <WarningIcon size={16} className="flex-none text-champagne-text" aria-hidden />
          <span className="flex-1"><span className="font-semibold">{a('gap', { count: tot.untouchedDeals, amount: compact(tot.untouchedMinor) })}</span> <span className="text-slate-strong">{a('gapBody')}</span></span>
          <Link href={`/${tenant}/objects/opportunity`} className={cn(relBtn, 'h-8 no-underline')}>{a('review', { count: tot.untouchedDeals })}</Link>
        </div>
      )}

      {q.isLoading ? <Skeleton className="h-64" /> : view === 'channels' ? (
        <section className="flex min-w-0 flex-col gap-3 rounded-card bg-surface p-5 shadow-[0_0_0_1px_var(--k-ring)]">
          <div className="flex items-baseline justify-between gap-3"><span className="text-lg font-semibold">{a('detail.title')}</span><button type="button" className="text-[13px] font-medium text-jade-link outline-none hover:underline focus-visible:ring-2 focus-visible:ring-focus" onClick={() => setView('summary')}>{a('detail.back')}</button></div>
          <Surface className="overflow-x-auto">
            <div style={{ minWidth: 900 }}>
              <HeadRow cols={DETAIL_COLS}><span>{a('detail.channelCampaign')}</span><span className="text-right">{a('detail.touches')}</span><span className="text-right">{a('detail.contacts')}</span><span className="text-right">{a('detail.opps')}</span><span className="text-right">{a('detail.pipeline')}</span><span className="text-right">{a('detail.won')}</span><span className="text-right">{a('detail.cost')}</span><span className="text-right">{a('detail.return')}</span></HeadRow>
              {channels.length === 0 ? <p className="m-0 px-4 py-6 text-center text-md text-slate">{a('emptyTable')}</p> : channels.map((c) => {
                const Icon = CHANNEL_ICON[c.channel];
                return (
                  <Fragment key={c.channel}>
                    <BodyRow cols={DETAIL_COLS} min={40} className="bg-surface-sunken font-semibold">
                      <span className="flex items-center gap-2">{Icon && <Icon size={14} aria-hidden />}{chName(c.channel)}</span>
                      <span className="text-right tabular-nums">{f.number(c.touches)}</span><span className="text-right tabular-nums">{f.number(c.contacts)}</span><span className="text-right tabular-nums">{(Math.round(c.opps[model] * 10) / 10).toLocaleString(f.locale)}</span>
                      <span className="text-right tabular-nums">{full(c.pipeline[model])}</span><span className="text-right tabular-nums">{full(c.credit[model])}</span><span className="text-right tabular-nums">{c.costMinor ? full(c.costMinor) : '—'}</span><span className="text-right tabular-nums">{returnText(c.credit[model], c.costMinor)}</span>
                    </BodyRow>
                    {campaigns.filter((x) => x.channel === c.channel).map((x) => (
                      <BodyRow key={x.key} cols={DETAIL_COLS} min={40}>
                        <Link href={`/${tenant}/marketing/attribution/${encodeURIComponent(x.key)}`} className="truncate pl-6 text-ink no-underline hover:underline">{x.name}</Link>
                        <span className="text-right tabular-nums">{f.number(x.touches)}</span><span className="text-right tabular-nums">{f.number(x.contacts)}</span><span />
                        <span />
                        <span className="text-right tabular-nums">{full(x.credit[model])}</span><span className="text-right tabular-nums">{x.costMinor ? full(x.costMinor) : '—'}</span><span className="text-right tabular-nums">{returnText(x.credit[model], x.costMinor)}</span>
                      </BodyRow>
                    ))}
                  </Fragment>
                );
              })}
              <BodyRow cols={DETAIL_COLS} min={44} className="border-t border-ink font-semibold">
                <span>{a('detail.all')}</span><span className="text-right tabular-nums">{f.number(sumC('touches'))}</span><span className="text-right tabular-nums">{f.number(sumC('contacts'))}</span><span className="text-right tabular-nums">{(Math.round(sumM('opps') * 10) / 10).toLocaleString(f.locale)}</span>
                <span className="text-right tabular-nums">{full(sumM('pipeline'))}</span><span className="text-right tabular-nums">{full(won)}</span><span className="text-right tabular-nums">{sumC('costMinor') ? full(sumC('costMinor')) : '—'}</span><span className="text-right tabular-nums">{returnText(won, sumC('costMinor'))}</span>
              </BodyRow>
            </div>
          </Surface>
          <p className="m-0 text-[13px] text-slate">{a('detail.note', { model: modelName })}</p>
          <span className="text-[12px] font-semibold tracking-[0.06em] text-slate uppercase">{a('detail.shareTitle')}</span>
          {r?.modelShare ? (
            <Surface className="max-w-[560px] overflow-x-auto">
              <HeadRow cols="minmax(0,1.4fr) repeat(4, 72px)"><span>{a('detail.shareHead', { channel: chName(r.modelShare.channel) })}</span>{MODEL_KEYS.map((m) => <span key={m} className="text-right">{a(`models.${m}`)}</span>)}</HeadRow>
              <BodyRow cols="minmax(0,1.4fr) repeat(4, 72px)" min={36}><span>{a('detail.shareRow')}</span>{MODEL_KEYS.map((m) => <span key={m} className="text-right tabular-nums">{r.modelShare![m] == null ? '—' : `${Math.round(r.modelShare![m]! * 100)}%`}</span>)}</BodyRow>
            </Surface>
          ) : <p className="m-0 text-[13px] text-slate">{a('detail.shareNone')}</p>}
        </section>
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)_340px] items-start gap-5 max-lg:grid-cols-1">
          <section className="flex min-w-0 flex-col gap-3 rounded-card bg-surface p-5 shadow-[0_0_0_1px_var(--k-ring)]">
            <div className="flex flex-wrap items-baseline justify-between gap-3"><span className="text-lg font-semibold">{a('byCampaign', { model: a(`modelLower.${model}`) })}</span><span className="text-[13px] text-slate">{a(`model.${model}`)}</span></div>
            <Surface className="overflow-x-auto">
              <div style={{ minWidth: 760 }}>
                <HeadRow cols={COLS}><span>{a('cols.campaign')}</span><span>{a('cols.type')}</span><span className="text-right">{a('cols.contacts')}</span><span className="text-right">{a('cols.deals')}</span><span>{a('cols.credited')}</span><span className="text-right">{a('cols.cost')}</span><span className="text-right">{a('cols.return')}</span></HeadRow>
                {campaigns.length === 0 ? <p className="m-0 px-4 py-8 text-center text-md text-slate">{a('empty')}</p> : campaigns.map((c) => (
                  <BodyRow key={c.key} cols={COLS} min={56}>
                    <Link href={`/${tenant}/marketing/attribution/${encodeURIComponent(c.key)}`} className="font-semibold text-ink no-underline hover:underline">{c.name}</Link>
                    <TypeChip>{t(typeLabelKey(c) as never)}</TypeChip>
                    <span className="text-right tabular-nums">{f.number(c.contacts)}</span>
                    <span className="text-right font-semibold tabular-nums">{f.number(c.dealsWon)}</span>
                    <span className="flex items-center gap-2"><span className="w-[72px] text-right text-[13px] font-semibold tabular-nums">{compact(c.credit[model])}</span><Bar pct={(c.credit[model] / maxCredit) * 100} /></span>
                    <span className="text-right tabular-nums">{full(c.costMinor)}</span>
                    <span className="text-right tabular-nums">{returnText(c.credit[model], c.costMinor)}</span>
                  </BodyRow>
                ))}
              </div>
            </Surface>
            <div className="flex flex-wrap items-center gap-3 text-[13px] text-slate">
              <span>{a('method')}</span>
              <button type="button" className="font-medium text-jade-link hover:underline" onClick={() => setCosting(true)}>{a('costs.add')}</button>
            </div>
            {!!tot?.otherCurrencyDeals && <p className="m-0 text-[13px] text-slate">{a('otherCurrency', { count: tot.otherCurrencyDeals })}</p>}
            {!!tot?.unpricedMessages && <p className="m-0 text-[13px] text-slate">{a('unpriced', { count: tot.unpricedMessages })}</p>}
            {!!tot?.foreignCosts && <p className="m-0 text-[13px] text-slate">{a('foreignCosts', { count: tot.foreignCosts })}</p>}
          </section>
          <div className="flex min-w-0 flex-col gap-5">
            <SideCard title={a('byChannel')} action={<button type="button" className="text-[13px] font-medium text-jade-link hover:underline" onClick={() => setView('channels')}>{a('channelDetail')}<ChevronRightIcon size={12} className="ml-1 inline" aria-hidden /></button>}>
              {channels.length === 0 ? <span className="text-[13px] text-slate">{a('emptyTable')}</span> : channels.map((c) => (
                <div key={c.channel} className="flex flex-col gap-1">
                  <div className="flex justify-between text-[13px] tabular-nums"><span>{chName(c.channel)}</span><span className="font-semibold">{compact(c.credit[model])}</span></div>
                  <Bar pct={(c.credit[model] / maxChannel) * 100} />
                </div>
              ))}
            </SideCard>
            <SideCard title={a('path')}>
              {r && r.typicalPath.length > 0 ? (
                <>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {[...r.typicalPath, 'won'].map((s, i) => (
                      <Fragment key={`${s}${i}`}>
                        {i > 0 && <ChevronRightIcon size={12} className="text-text-disabled" aria-hidden />}
                        <TypeChip>{t(`step.${s}` as never)}</TypeChip>
                      </Fragment>
                    ))}
                  </div>
                  {r.eventEffect && r.eventEffect.daysFaster > 0 && r.eventEffect.sizeRatio > 1 && <span className="text-[13px] leading-normal text-slate-strong">{a('pathEffect', { days: r.eventEffect.daysFaster, ratio: r.eventEffect.sizeRatio })}</span>}
                </>
              ) : <span className="text-[13px] text-slate">{a('detail.shareNone')}</span>}
            </SideCard>
          </div>
        </div>
      )}
      <AddCost open={costing} onOpenChange={setCosting} />
    </RelayPage>
  );
}
