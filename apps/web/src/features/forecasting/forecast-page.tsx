'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { Breadcrumb, Button, Dialog, EmptyState, Field, initials, Input, Select, Skeleton } from '@kasuwa/ui';
import { Fig, PageHead, TabStrip } from '@/features/sales/page-head';
import { api, getTenant } from '@/lib/api';
import type { ItemResponse, ListResponse } from '@/lib/contracts';
import { useFormat } from '@/lib/preferences';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';
import { BreadcrumbSlot } from '@/shell/page-chrome';

type Amounts = { PIPELINE: number; BEST_CASE: number; COMMIT: number; CLOSED: number };
type Period = { id: string; name: string; kind: string; startsOn: string; endsOn: string };
type Row = { memberId: string; name: string; own: Amounts; rollup: Amounts; adjusted: Amounts; forecast: Amounts; quota: number | null; quotaDerived: boolean; attainmentPct: number | null; adjustedCategories: string[] };
type TerrRow = { territoryId: string; name: string; parentId: string | null; forecast: Amounts; quota: number | null; attainmentPct: number | null };
type Forecast = { period: Period; rows: Row[]; unassigned: Amounts };
type TerritoryForecast = { period: Period; rows: TerrRow[] };
type Drill = { id: string; name: string; stage: string; category: string; amount: { amountMinor: number } | null; closeDate: string | null };
const CATS = ['CLOSED', 'COMMIT', 'BEST_CASE', 'PIPELINE'] as const;

export function ForecastPage() {
  const t = useTranslations('forecasting');
  const fmt = useFormat();
  const qc = useQueryClient();
  const [periodId, setPeriodId] = useState<string>('');
  const [drill, setDrill] = useState<{ memberId: string; name: string; category?: string } | null>(null);
  const [adjust, setAdjust] = useState<Row | null>(null);
  const [setup, setSetup] = useState(false);
  const money = (minor: number) => fmt.money({ amountMinor: String(Math.round(minor)), currencyCode: fmt.currency });

  const periods = useQuery({ queryKey: qk(getTenant(), 'fiscal', 'quarters'), queryFn: async () => (await api.get<ListResponse<Period>>('/fiscal/periods', { query: { kind: 'QUARTER' } })).data });
  const current = useQuery({ queryKey: qk(getTenant(), 'fiscal', 'current'), queryFn: async () => (await api.get<ItemResponse<Period | null>>('/fiscal/current', { query: { kind: 'QUARTER' } })).data });
  useEffect(() => {
    if (!periodId && current.data) setPeriodId(current.data.id);
    else if (!periodId && periods.data?.[0]) setPeriodId(periods.data[0].id);
  }, [periodId, current.data, periods.data]);

  const role = useQuery({ queryKey: qk(getTenant(), 'forecast', periodId, 'role'), enabled: !!periodId, queryFn: async () => (await api.get<ItemResponse<Forecast>>('/forecast', { query: { periodId } })).data });
  const terr = useQuery({ queryKey: qk(getTenant(), 'forecast', periodId, 'territory'), enabled: !!periodId, queryFn: async () => (await api.get<ItemResponse<TerritoryForecast>>('/forecast', { query: { periodId, view: 'territory' } })).data });

  const cell = (v: number, onClick?: () => void) => (
    <td className="p-2 text-right tabular-nums">{onClick ? <button type="button" className="hover:underline" onClick={onClick}>{money(v)}</button> : money(v)}</td>
  );

  const rows = role.data?.rows ?? [];
  const total = {
    quota: rows.reduce((n, r) => n + (r.quota ?? 0), 0),
    CLOSED: rows.reduce((n, r) => n + r.forecast.CLOSED, 0), COMMIT: rows.reduce((n, r) => n + r.forecast.COMMIT, 0),
    BEST_CASE: rows.reduce((n, r) => n + r.forecast.BEST_CASE, 0), PIPELINE: rows.reduce((n, r) => n + r.forecast.PIPELINE, 0),
  };
  const periodName = periods.data?.find((p) => p.id === periodId)?.name ?? '';
  const [tab, setTab] = useState('role');
  const M = (v: number) => fmt.number(v / 100 / 1_000_000, { maximumFractionDigits: 1 }).replace(/^(\d+)$/, '$1.0');
  const GRID = 'grid grid-cols-[178px_76px_84px_80px_84px_80px_minmax(0,1fr)]';
  const head = (label: string, right = true) => <span className={`flex h-9 items-center px-3 text-[12px] font-medium tracking-[0.06em] whitespace-nowrap text-slate uppercase ${right ? 'justify-end' : ''}`}>{label}</span>;
  const num = (v: number, strong?: boolean, onClick?: () => void) => (
    <span className="flex flex-col items-end justify-center px-3 text-right tabular-nums">
      {onClick ? <button type="button" className={`hover:underline ${strong ? 'font-semibold' : 'font-medium'}`} onClick={onClick}>{M(v)}</button> : <span className={strong ? 'font-semibold' : 'font-medium'}>{M(v)}</span>}
    </span>
  );
  const roleTable = role.data && (
    <div role="grid" aria-label={t('ui.gridLabel')} className="rounded-xl shadow-[inset_0_0_0_1px_var(--k-ring)]">
      <div role="row" className={`${GRID} rounded-t-xl border-b border-ring bg-surface-sunken`}>
        <span className="flex h-9 items-center pr-3 pl-4 text-[12px] font-medium tracking-[0.06em] text-slate uppercase">{t('member')}</span>
        {head(t('quota'))}{head(t('category.CLOSED'))}{head(t('category.COMMIT'))}{head(t('category.BEST_CASE'))}{head(t('category.PIPELINE'))}{head(t('attainment'), false)}
      </div>
      {role.data.rows.map((r) => (
        <div key={r.memberId} role="row" className={`${GRID} min-h-[52px] items-stretch border-b border-divider text-[14px]`}>
          <span className="flex items-center gap-2 pr-3 pl-4"><span className="inline-flex size-[22px] flex-none items-center justify-center rounded-full bg-status-offline-tint text-[9px] font-bold text-slate-strong">{initials(r.name)}</span><span className="font-semibold whitespace-nowrap">{r.name}</span></span>
          <span className="flex items-center justify-end px-3 font-medium text-slate tabular-nums">{r.quota === null ? '–' : `${M(r.quota)}${r.quotaDerived ? ' *' : ''}`}</span>
          <span className="flex flex-col items-end justify-center px-3 text-right font-semibold tabular-nums">
            <button type="button" className="hover:underline" onClick={() => setDrill({ memberId: r.memberId, name: r.name, category: 'CLOSED' })}>{M(r.forecast.CLOSED)}</button>
            {r.attainmentPct !== null && <span className="block text-[11px] font-normal text-slate">{t('ui.ofTarget', { pct: fmt.number(r.attainmentPct, { maximumFractionDigits: 0 }) })}</span>}
          </span>
          {num(r.forecast.COMMIT, true, () => setDrill({ memberId: r.memberId, name: r.name, category: 'COMMIT' }))}
          {num(r.forecast.BEST_CASE, false, () => setDrill({ memberId: r.memberId, name: r.name, category: 'BEST_CASE' }))}
          {num(r.forecast.PIPELINE, false, () => setDrill({ memberId: r.memberId, name: r.name, category: 'PIPELINE' }))}
          <span className="flex items-center gap-2 px-3 text-[13px] text-slate-strong">
            {r.adjustedCategories.length > 0 && <span className="text-champagne-text">{t('adjusted')}</span>}
            <button type="button" className="ml-auto text-[13px] text-slate-strong hover:underline" onClick={() => setAdjust(r)}>{t('adjust')}</button>
          </span>
        </div>
      ))}
      <div role="row" className={`${GRID} min-h-[52px] items-center rounded-b-xl bg-surface-sunken text-[14px] font-semibold`}>
        <span className="pr-3 pl-4">{t('ui.teamTotal', { period: periodName })}</span>
        <span className="px-3 text-right tabular-nums">{M(total.quota)}</span>
        <span className="px-3 text-right tabular-nums">{M(total.CLOSED)}</span>
        <span className="px-3 text-right tabular-nums">{M(total.COMMIT)}</span>
        <span className="px-3 text-right tabular-nums">{M(total.BEST_CASE)}</span>
        <span className="px-3 text-right tabular-nums">{M(total.PIPELINE)}</span>
        <span />
      </div>
    </div>
  );

  const terrTable = terr.data && (
    terr.data.rows.length === 0 ? <EmptyState title={t('noTerritories')} description={t('noTerritoriesHint')} /> : (
      <table className="w-full text-sm">
        <thead><tr className="border-b border-border text-left text-fg-muted"><th className="p-2 font-medium">{t('territory')}</th>{CATS.map((c) => <th key={c} className="p-2 text-right font-medium">{t(`category.${c}`)}</th>)}<th className="p-2 text-right font-medium">{t('quota')}</th><th className="p-2 text-right font-medium">{t('attainment')}</th></tr></thead>
        <tbody>
          {terr.data.rows.map((r) => (
            <tr key={r.territoryId} className="border-b border-border">
              <td className="p-2 font-medium">{r.name}</td>
              {CATS.map((c) => cell(r.forecast[c]))}
              <td className="p-2 text-right tabular-nums">{r.quota === null ? '–' : money(r.quota)}</td>
              <td className="p-2 text-right tabular-nums">{r.attainmentPct === null ? '–' : `${r.attainmentPct}%`}</td>
            </tr>
          ))}
        </tbody>
      </table>
    )
  );

  return (
    <div className="flex min-h-full flex-col bg-surface">
      <BreadcrumbSlot><Breadcrumb navLabel={t('breadcrumb')} items={[{ label: t('title') }]} /></BreadcrumbSlot>
      {periods.isPending ? <div className="p-6"><Skeleton className="h-24 w-full" /></div> : !periods.data?.length ? (
        <EmptyState title={t('noCalendar')} description={t('noCalendarHint')} action={<Button variant="primary" onClick={() => setSetup(true)}>{t('setupCalendar')}</Button>} />
      ) : (
        <>
          <PageHead
            eyebrow={t('ui.eyebrow')}
            title={t('ui.periodTitle', { period: periodName })}
            summary={role.data ? <>{t('ui.teamForecast')} <Fig>{money(total.CLOSED + total.COMMIT)}</Fig> {t('ui.ofTargetWord')} <Fig>{money(total.quota)}</Fig> {t('ui.target')} · {t('ui.bestCase').toLowerCase()} <Fig>{money(total.BEST_CASE + total.CLOSED + total.COMMIT)}</Fig></> : undefined}
            actions={<>
              <Select aria-label={t('period')} className="min-w-44" value={periodId} onValueChange={setPeriodId} options={periods.data.map((p) => ({ value: p.id, label: p.name }))} />
              <Button className="h-10 rounded-control" onClick={() => setSetup(true)}>{t('setupCalendar')}</Button>
            </>}
          />
          <TabStrip label={t('title')} value={tab} onChange={setTab} tabs={[{ key: 'role', label: t('byRole'), count: rows.length ? t('ui.repsCount', { count: rows.length }) : undefined }, { key: 'territory', label: t('byTerritory') }]} />
          <div className="px-6 pt-[18px] pb-7 max-sm:px-4">
            {role.isPending ? <Skeleton className="h-40 w-full" /> : tab === 'role' ? (
              <div className="flex flex-col gap-2">
                <div className="overflow-x-auto">{roleTable}</div>
                {role.data?.rows.some((r) => r.quotaDerived) && <p className="m-0 text-[13px] text-slate-strong">{t('derivedQuota')}</p>}
              </div>
            ) : <div className="overflow-x-auto">{terr.isPending ? <Skeleton className="h-24 w-full" /> : terrTable}</div>}
          </div>
        </>
      )}
      {drill && <DrillDialog periodId={periodId} target={drill} onClose={() => setDrill(null)} money={money} />}
      {adjust && <AdjustDialog periodId={periodId} row={adjust} onClose={() => setAdjust(null)} onSaved={() => qc.invalidateQueries({ queryKey: qk(getTenant(), 'forecast') })} />}
      <SetupDialog open={setup} onOpenChange={setSetup} onSaved={() => qc.invalidateQueries({ queryKey: qk(getTenant(), 'fiscal') })} />
    </div>
  );
}

function DrillDialog({ periodId, target, onClose, money }: { periodId: string; target: { memberId: string; name: string; category?: string }; onClose: () => void; money: (n: number) => string }) {
  const t = useTranslations('forecasting');
  const q = useQuery({
    queryKey: qk(getTenant(), 'forecast', 'drill', periodId, target.memberId, target.category),
    queryFn: async () => (await api.get<ItemResponse<Drill[]>>('/forecast/drilldown', { query: { periodId, memberId: target.memberId, includeTeam: 'true', ...(target.category ? { category: target.category } : {}) } })).data,
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} size="lg" title={t('drillTitle', { name: target.name })} closeLabel={t('close')}>
      {q.isPending ? <Skeleton className="h-24 w-full" /> : !q.data?.length ? <EmptyState title={t('noDeals')} /> : (
        <table className="w-full text-sm">
          <tbody>{q.data.map((d) => (
            <tr key={d.id} className="border-b border-border"><td className="p-2">{d.name}</td><td className="p-2 text-fg-muted">{d.stage}</td><td className="p-2 text-fg-muted">{d.closeDate}</td><td className="p-2 text-right tabular-nums">{d.amount ? money(d.amount.amountMinor) : '–'}</td></tr>
          ))}</tbody>
        </table>
      )}
    </Dialog>
  );
}

function AdjustDialog({ periodId, row, onClose, onSaved }: { periodId: string; row: Row; onClose: () => void; onSaved: () => void }) {
  const t = useTranslations('forecasting');
  const [category, setCategory] = useState<(typeof CATS)[number]>('COMMIT');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const history = useQuery({ queryKey: qk(getTenant(), 'forecast', 'history', periodId, row.memberId), queryFn: async () => (await api.get<ItemResponse<{ id: string; category: string; previousMinor: number; amountMinor: number; note: string | null; createdAt: string }[]>>('/forecast/adjustments', { query: { periodId, memberId: row.memberId } })).data });
  const save = useMutation({
    mutationFn: () => api.post('/forecast/adjustments', { periodId, memberId: row.memberId, category, amountMinor: Math.round(Number(amount) * 100), note: note || undefined }),
    onSuccess: () => { onSaved(); void history.refetch(); setAmount(''); setNote(''); notify.success(t('adjustSaved')); },
    onError: (e) => notify.error(e),
  });
  const valid = amount !== '' && Number(amount) >= 0;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={t('adjustTitle', { name: row.name })} closeLabel={t('close')}
      footer={<Button variant="primary" disabled={!valid || save.isPending} onClick={() => save.mutate()}>{t('saveAdjustment')}</Button>}>
      <div className="flex flex-col gap-3">
        <Field label={t('categoryLabel')}>{(id) => <Select id={id} value={category} onValueChange={(v) => setCategory(v as (typeof CATS)[number])} options={CATS.map((c) => ({ value: c, label: t(`category.${c}`) }))} />}</Field>
        <Field label={t('newAmount')} hint={t('amountHint')}>{(id) => <Input id={id} type="number" min={0} value={amount} onChange={(e) => setAmount(e.target.value)} />}</Field>
        <Field label={t('note')}>{(id) => <Input id={id} value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
        <h3 className="text-sm font-medium">{t('history')}</h3>
        {history.data?.length ? (
          <ul className="text-sm text-fg-muted">{history.data.map((h) => <li key={h.id}>{t(`category.${h.category}`)}: {h.previousMinor / 100} → {h.amountMinor / 100}{h.note ? ` (${h.note})` : ''}</li>)}</ul>
        ) : <p className="text-sm text-fg-muted">{t('noHistory')}</p>}
      </div>
    </Dialog>
  );
}

function SetupDialog({ open, onOpenChange, onSaved }: { open: boolean; onOpenChange: (o: boolean) => void; onSaved: () => void }) {
  const t = useTranslations('forecasting');
  const year = new Date().getFullYear();
  const [startMonth, setStartMonth] = useState('1');
  const save = useMutation({
    mutationFn: () => api.put('/fiscal/calendar', { kind: 'STANDARD', startMonth: Number(startMonth), years: [year - 1, year, year + 1] }),
    onSuccess: () => { onSaved(); onOpenChange(false); notify.success(t('calendarSaved')); },
    onError: (e) => notify.error(e),
  });
  const months = Array.from({ length: 12 }, (_, i) => ({ value: String(i + 1), label: new Date(2000, i, 1).toLocaleString(undefined, { month: 'long' }) }));
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={t('setupCalendar')} description={t('setupHint')} closeLabel={t('close')}
      footer={<Button variant="primary" disabled={save.isPending} onClick={() => save.mutate()}>{t('saveCalendar')}</Button>}>
      <Field label={t('startMonth')}>{(id) => <Select id={id} value={startMonth} onValueChange={setStartMonth} options={months} />}</Field>
    </Dialog>
  );
}
