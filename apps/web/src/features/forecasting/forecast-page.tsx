'use client';

import { PageTitle } from '@/shell/page-chrome';
import { userDateTimeFormat, userNumberFormat } from '@/lib/locale-defaults';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { Button, CalendarIcon, CheckIcon, ChevronDownIcon, Dialog, DownloadIcon, DropdownMenu, EmptyState, Field, initials, Input, LockIcon, Select, Skeleton } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import type { ItemResponse, ListResponse } from '@/lib/contracts';
import { useFormat } from '@/lib/preferences';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';
import { BodyRow, Crumbs, HeadRow, Pill, RelayHeader, RelayPage, Seg, StatCards, Surface, relBtn, relChip, relPrimary } from '@/features/relay/relay-ui';
import { useMyProfile } from '@/features/settings/profile/use-profile';
import { ForecastChart } from './forecast-chart';
import { dayKey, whenText } from './lock-format';
import { PeriodControls } from './period-controls';

type Amounts = { PIPELINE: number; BEST_CASE: number; COMMIT: number; CLOSED: number };
type Period = { id: string; name: string; kind: string; startsOn: string; endsOn: string };
type Row = { memberId: string; name: string; own: Amounts; rollup: Amounts; adjusted: Amounts; forecast: Amounts; quota: number | null; quotaDerived: boolean; attainmentPct: number | null; adjustedCategories: string[] };
type TerrRow = { territoryId: string; name: string; parentId: string | null; forecast: Amounts; adjusted?: Amounts; own: Amounts; rollup: Amounts; quota: number | null; attainmentPct: number | null };
type Submission = { memberId: string; submittedAt: string };
type Totals = { quota: number; closed: number; commit: number; bestCase: number; pipeline: number };
type Reminder = { memberId: string; sentAt: string };
export type Lock = { lockAt: string; custom: boolean; locked: boolean; reopenedUntil: string | null; reopenedBy: string | null; reopenReason: string | null };
type Forecast = { period: Period; rows: Row[]; unassigned: Amounts; submissions: Submission[]; reminders: Reminder[]; lock: Lock; totals: Totals };
type TerritoryForecast = { period: Period; rows: TerrRow[] };
type Trend = { weeks: number; currentWeek: number; closed: number[]; daysLeft: number };
type Drill = { id: string; name: string; stage: string; category: string; amount: { amountMinor: number } | null; closeDate: string | null };
const CATS = ['CLOSED', 'COMMIT', 'BEST_CASE', 'PIPELINE'] as const;
const COLS = 'minmax(0,1.4fr) 96px 104px 104px 104px 104px minmax(0,1.2fr) 132px';

/** Forecast: five totals, closed won against an even plan, then one row per rep (or territory) with attainment. */
export function ForecastPage() {
  const t = useTranslations('forecasting');
  const fmt = useFormat();
  const qc = useQueryClient();
  const [periodId, setPeriodId] = useState<string>('');
  const [drill, setDrill] = useState<{ memberId: string; name: string; category?: string } | null>(null);
  const [adjust, setAdjust] = useState<Row | null>(null);
  const [setup, setSetup] = useState(false);
  const [tab, setTab] = useState<'role' | 'territory'>('role');
  const [reopening, setReopening] = useState(false);
  const profile = useMyProfile();
  const flags = profile.data?.permissionFlags ?? [];
  const isManager = flags.includes('FORECAST_ADJUST') || flags.includes('REVENUE_ADMIN');

  const symbol = userNumberFormat(fmt.locale, { style: 'currency', currency: fmt.currency, currencyDisplay: 'narrowSymbol' }).formatToParts(0).find((p) => p.type === 'currency')?.value ?? fmt.currency;
  /** Whole-number minor units to "₦580.0m": one decimal, millions, everywhere. */
  const oneDecimal = userNumberFormat(fmt.locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const M = (minor: number) => `${symbol}${oneDecimal.format(minor / 100 / 1_000_000)}m`;
  const money = (minor: number) => fmt.money({ amountMinor: String(Math.round(minor)), currencyCode: fmt.currency });

  const periods = useQuery({ queryKey: qk(getTenant(), 'fiscal', 'quarters'), queryFn: async () => (await api.get<ListResponse<Period>>('/fiscal/periods', { query: { kind: 'QUARTER' } })).data });
  const current = useQuery({ queryKey: qk(getTenant(), 'fiscal', 'current'), queryFn: async () => (await api.get<ItemResponse<Period | null>>('/fiscal/current', { query: { kind: 'QUARTER' } })).data });
  useEffect(() => {
    if (!periodId && current.data) setPeriodId(current.data.id);
    else if (!periodId && periods.data?.[0]) setPeriodId(periods.data[0].id);
  }, [periodId, current.data, periods.data]);

  const role = useQuery({ queryKey: qk(getTenant(), 'forecast', periodId, 'role'), enabled: !!periodId, queryFn: async () => (await api.get<ItemResponse<Forecast>>('/forecast', { query: { periodId } })).data });
  const terr = useQuery({ queryKey: qk(getTenant(), 'forecast', periodId, 'territory'), enabled: !!periodId, queryFn: async () => (await api.get<ItemResponse<TerritoryForecast>>('/forecast', { query: { periodId, view: 'territory' } })).data });
  const trend = useQuery({ queryKey: qk(getTenant(), 'forecast', periodId, 'trend'), enabled: !!periodId, queryFn: async () => (await api.get<ItemResponse<Trend>>('/forecast/trend', { query: { periodId } })).data });
  const submit = useMutation({
    mutationFn: () => api.post('/forecast/submissions', { periodId }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: qk(getTenant(), 'forecast') }); notify.success(t('submitted')); },
    onError: (e) => notify.error(e),
  });

  const period = periods.data?.find((p) => p.id === periodId);
  const rows = role.data?.rows ?? [];
  const subs = new Map((role.data?.submissions ?? []).map((s) => [s.memberId, s.submittedAt]));
  const reminders = new Map((role.data?.reminders ?? []).map((r) => [r.memberId, r.sentAt]));
  const lock = role.data?.lock;
  const lockText = !lock ? null : lock.locked ? t('locked') : lock.reopenedUntil ? t('reopenedUntil', { when: whenText(lock.reopenedUntil, fmt.timeZone, fmt.locale) }) : t('locksAt', { when: whenText(lock.lockAt, fmt.timeZone, fmt.locale) });
  /** "Reminder sent today" when it went out today in the viewer's time zone, else the day and time it went out. */
  const reminderText = (iso: string) => (dayKey(iso, fmt.timeZone) === dayKey(new Date().toISOString(), fmt.timeZone) ? t('reminderToday') : t('reminderSent', { when: whenText(iso, fmt.timeZone, fmt.locale) }));
  // The team figure comes from the API so Home shows the very same numbers (a hierarchy is never double counted there).
  const tt = role.data?.totals;
  const total = { quota: tt?.quota ?? 0, closed: tt?.closed ?? 0, commit: tt?.commit ?? 0, best: tt?.bestCase ?? 0, pipeline: tt?.pipeline ?? 0 };
  const pct = (v: number, of: number) => (of > 0 ? Math.round((v / of) * 100) : 0);
  const submittedCount = rows.filter((r) => subs.has(r.memberId)).length;
  const range = period ? `${userDateTimeFormat(fmt.locale, { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${period.startsOn}T00:00:00Z`))} – ${userDateTimeFormat(fmt.locale, { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${period.endsOn}T00:00:00Z`))}` : '';
  const updated = (iso: string) => t('updated', { when: `${userDateTimeFormat(fmt.locale, { weekday: 'short', timeZone: fmt.timeZone }).format(new Date(iso))} ${userDateTimeFormat(fmt.locale, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: fmt.timeZone }).format(new Date(iso))}` });

  const exportCsv = () => {
    const esc = (v: string) => `"${v.replace(/"/g, '""')}"`;
    const head = [t('member'), t('quota'), t('category.CLOSED'), t('category.COMMIT'), t('category.BEST_CASE'), t('category.PIPELINE'), t('attainment')];
    const major = (v: number) => String(v / 100);
    const lines = (tab === 'role'
      ? rows.map((r) => [r.name, major(r.quota ?? 0), major(r.forecast.CLOSED), major(r.forecast.COMMIT), major(r.forecast.BEST_CASE), major(r.adjusted.PIPELINE), String(r.attainmentPct ?? '')])
      : (terr.data?.rows ?? []).map((r) => [r.name, major(r.quota ?? 0), major(r.forecast.CLOSED), major(r.forecast.COMMIT), major(r.forecast.BEST_CASE), major(r.rollup.PIPELINE), String(r.attainmentPct ?? '')])
    ).map((l) => l.map(esc).join(','));
    const url = URL.createObjectURL(new Blob([[head.map(esc).join(','), ...lines].join('\n')], { type: 'text/csv' }));
    Object.assign(document.createElement('a'), { href: url, download: 'forecast.csv' }).click();
    URL.revokeObjectURL(url);
  };

  const num = (v: number, strong: boolean, onClick?: () => void) => (
    <span className={`text-right tabular-nums ${strong ? 'font-semibold' : ''}`}>
      {onClick ? <button type="button" className="hover:underline" onClick={onClick}>{M(v)}</button> : M(v)}
    </span>
  );
  const attain = (p: number, hideLabel?: boolean) => (
    <span className="flex items-center gap-2">
      <span className="relative h-2 flex-1 rounded-[3px] bg-divider"><span className="absolute top-0 bottom-0 left-0 rounded-[3px] bg-jade" style={{ width: `${Math.min(100, p)}%` }} /></span>
      <span className={`w-10 text-right text-[13px] font-semibold tabular-nums ${hideLabel ? 'sr-only' : ''}`}>{p}%</span>
    </span>
  );

  const empty = !periods.isPending && !periods.data?.length;
  return (
    <RelayPage>
      <Crumbs items={[t('crumb'), t('title')]} />
      {empty && <PageTitle>{t('title')}</PageTitle>}
      {empty ? (
        <EmptyState title={t('noCalendar')} description={t('noCalendarHint')} action={<Button variant="primary" onClick={() => setSetup(true)}>{t('setupCalendar')}</Button>} />
      ) : periods.isPending || !period ? (
        <Skeleton className="h-24 w-full" />
      ) : (
        <>
          <RelayHeader
            title={t('title')}
            subtitle={[period.name, range, role.data && rows.length ? t('submittedCount', { done: submittedCount, total: rows.length }) : null, lockText].filter(Boolean).join(' · ')}
            actions={
              <>
                <DropdownMenu
                  align="end"
                  trigger={<button type="button" className={relChip} aria-label={t('period')}><CalendarIcon size={14} aria-hidden />{period.name}<ChevronDownIcon size={12} aria-hidden /></button>}
                  items={(periods.data ?? []).map((p) => ({ label: p.name, icon: p.id === periodId ? <CheckIcon size={14} /> : <span className="size-3.5" />, onSelect: () => setPeriodId(p.id) }))}
                />
                {isManager && lock && <PeriodControls periodId={periodId} periodName={period.name} lockAt={lock.lockAt} custom={lock.custom} locked={lock.locked} notSubmitted={Math.max(0, rows.length - submittedCount)} />}
                <Seg label={t('title')} value={tab} onChange={setTab} options={[{ value: 'role', label: t('byRep') }, { value: 'territory', label: t('byTerritory') }]} />
                <button type="button" className={relBtn} onClick={exportCsv}><DownloadIcon size={16} aria-hidden />{t('export')}</button>
                <button type="button" className={relPrimary} disabled={submit.isPending || !rows.length || !!lock?.locked} onClick={() => submit.mutate()}>{t('submitTeam')}</button>
              </>
            }
          />
          {lock?.locked && (
            <div role="status" className="flex flex-wrap items-center gap-3 rounded-[12px] bg-champagne-tint px-4 py-3 text-md text-champagne-text shadow-[inset_2px_0_0_var(--k-champagne)]">
              <LockIcon size={16} aria-hidden className="flex-none" />
              <span className="min-w-0 flex-1">{t('lockedBanner', { when: whenText(lock.lockAt, fmt.timeZone, fmt.locale) })}</span>
              {isManager && <button type="button" className={relBtn} onClick={() => setReopening(true)}>{t('reopen')}</button>}
            </div>
          )}
          <StatCards
            items={[
              { key: 'quota', label: t('stat.quota'), value: M(total.quota), sub: t('stat.quotaSub', { count: rows.length }) },
              { key: 'closed', label: t('stat.closed'), value: M(total.closed), sub: t('stat.closedSub', { pct: pct(total.closed, total.quota) }) },
              { key: 'commit', label: t('stat.commit'), value: M(total.commit), sub: t('stat.commitSub', { pct: pct(total.commit, total.quota) }) },
              { key: 'best', label: t('stat.best'), value: M(total.best), sub: t('stat.bestSub', { pct: pct(total.best, total.quota) }) },
              { key: 'gap', label: t('stat.gap'), value: M(Math.max(0, total.quota - total.commit)), attention: true, sub: t('stat.gapSub', { days: trend.data?.daysLeft ?? 0 }) },
            ]}
          />
          <ForecastChart title={t('chart.title')} note={t('chart.note', { weeks: trend.data?.weeks ?? 13, symbol })} quotaMinor={total.quota} trend={trend.data} fmtInt={(v) => `${symbol}${Math.round(v / 100 / 1_000_000)}m`} labels={{ plan: t('chart.plan'), closed: t('chart.closed'), today: t('chart.today'), week: (n: number) => t('chart.week', { n }) }} />
          {role.isPending ? <Skeleton className="h-40 w-full" /> : tab === 'role' ? (
            <>
              <Surface>
                <div role="grid" aria-label={t('ui.gridLabel')} className="overflow-x-auto">
                  <div className="min-w-[960px]">
                    <HeadRow cols={COLS}>
                      <span>{t('rep')}</span><span className="text-right">{t('quota')}</span><span className="text-right">{t('category.CLOSED')}</span><span className="text-right">{t('category.COMMIT')}</span><span className="text-right">{t('category.BEST_CASE')}</span><span className="text-right">{t('category.PIPELINE')}</span><span>{t('attainment')}</span><span>{t('forecastCol')}</span>
                    </HeadRow>
                    {rows.map((r) => {
                      const sent = subs.get(r.memberId);
                      const setDr = (category?: string) => () => setDrill({ memberId: r.memberId, name: r.name, category });
                      return (
                        <BodyRow key={r.memberId} cols={COLS} min={56}>
                          <span className="flex min-w-0 items-center gap-3">
                            <span className="flex size-7 flex-none items-center justify-center rounded-full bg-divider text-[12px] font-semibold text-slate-strong">{initials(r.name)}</span>
                            <span className="flex min-w-0 flex-col">
                              <button type="button" className="truncate text-left font-semibold hover:underline" onClick={setDr()}>{r.name}</button>
                              <span className="truncate text-[12px] text-slate">{sent ? updated(sent) : reminders.has(r.memberId) ? reminderText(reminders.get(r.memberId)!) : t('notSubmittedYet')}{r.adjustedCategories.length > 0 ? ` · ${t('adjusted')}` : ''}</span>
                            </span>
                          </span>
                          <span className="text-right tabular-nums">{r.quota === null ? '–' : `${M(r.quota)}${r.quotaDerived ? ' *' : ''}`}</span>
                          {num(r.forecast.CLOSED, true, setDr('CLOSED'))}
                          {num(r.forecast.COMMIT, false, setDr('COMMIT'))}
                          {num(r.forecast.BEST_CASE, false, setDr('BEST_CASE'))}
                          {num(r.adjusted.PIPELINE, false, setDr('PIPELINE'))}
                          {attain(Math.round(r.attainmentPct ?? 0))}
                          {sent ? <Pill><CheckIcon size={12} strokeWidth={2.2} aria-hidden />{t('statusSubmitted')}</Pill> : <Pill tone="champagne">{t('statusNot')}</Pill>}
                        </BodyRow>
                      );
                    })}
                    <BodyRow cols={COLS} min={48} className="bg-surface-sunken font-semibold">
                      <span>{t('team')}</span>
                      <span className="text-right tabular-nums">{M(total.quota)}</span>
                      <span className="text-right tabular-nums">{M(total.closed)}</span>
                      <span className="text-right tabular-nums">{M(total.commit)}</span>
                      <span className="text-right tabular-nums">{M(total.best)}</span>
                      <span className="text-right tabular-nums">{M(total.pipeline)}</span>
                      {attain(pct(total.closed, total.quota))}
                      <span />
                    </BodyRow>
                  </div>
                </div>
              </Surface>
              {rows.some((r) => r.quotaDerived) && <p className="m-0 -mt-2 text-[13px] text-slate-strong">{t('derivedQuota')}</p>}
              {rows.length === 0 && <EmptyState title={t('noRows')} />}
            </>
          ) : terr.isPending ? <Skeleton className="h-24 w-full" /> : !terr.data?.rows.length ? (
            <EmptyState title={t('noTerritories')} description={t('noTerritoriesHint')} />
          ) : (
            <Surface>
              <div role="grid" className="overflow-x-auto">
                <div className="min-w-[960px]">
                  <HeadRow cols={COLS}>
                    <span>{t('territory')}</span><span className="text-right">{t('quota')}</span><span className="text-right">{t('category.CLOSED')}</span><span className="text-right">{t('category.COMMIT')}</span><span className="text-right">{t('category.BEST_CASE')}</span><span className="text-right">{t('category.PIPELINE')}</span><span>{t('attainment')}</span><span />
                  </HeadRow>
                  {terr.data.rows.map((r) => (
                    <BodyRow key={r.territoryId} cols={COLS} min={56}>
                      <span className="truncate font-semibold">{r.name}</span>
                      <span className="text-right tabular-nums">{r.quota === null ? '–' : M(r.quota)}</span>
                      {num(r.forecast.CLOSED, true)}{num(r.forecast.COMMIT, false)}{num(r.forecast.BEST_CASE, false)}{num(r.rollup.PIPELINE, false)}
                      {attain(Math.round(r.attainmentPct ?? 0))}
                      <span />
                    </BodyRow>
                  ))}
                </div>
              </div>
            </Surface>
          )}
        </>
      )}
      {drill && <DrillDialog periodId={periodId} target={drill} onClose={() => setDrill(null)} money={money} onAdjust={() => { const r = rows.find((x) => x.memberId === drill.memberId); if (r) { setDrill(null); setAdjust(r); } }} />}
      {adjust && <AdjustDialog periodId={periodId} row={adjust} onClose={() => setAdjust(null)} onSaved={() => qc.invalidateQueries({ queryKey: qk(getTenant(), 'forecast') })} />}
      {reopening && <ReopenDialog periodId={periodId} periodName={period?.name ?? ''} onClose={() => setReopening(false)} onDone={() => { setReopening(false); void qc.invalidateQueries({ queryKey: qk(getTenant(), 'forecast') }); }} />}
      <SetupDialog open={setup} onOpenChange={setSetup} onSaved={() => qc.invalidateQueries({ queryKey: qk(getTenant(), 'fiscal') })} />
    </RelayPage>
  );
}

function DrillDialog({ periodId, target, onClose, money, onAdjust }: { periodId: string; target: { memberId: string; name: string; category?: string }; onClose: () => void; money: (n: number) => string; onAdjust: () => void }) {
  const t = useTranslations('forecasting');
  const q = useQuery({
    queryKey: qk(getTenant(), 'forecast', 'drill', periodId, target.memberId, target.category),
    queryFn: async () => (await api.get<ItemResponse<Drill[]>>('/forecast/drilldown', { query: { periodId, memberId: target.memberId, includeTeam: 'true', ...(target.category ? { category: target.category } : {}) } })).data,
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} size="lg" title={t('drillTitle', { name: target.name })} closeLabel={t('close')} footer={<Button variant="secondary" onClick={onAdjust}>{t('adjust')}</Button>}>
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

const REOPEN_HOURS = [24, 48, 72, 168];

/** A manager reopens a locked period for a while. The reason goes to the audit log with their name. */
function ReopenDialog({ periodId, periodName, onClose, onDone }: { periodId: string; periodName: string; onClose: () => void; onDone: () => void }) {
  const t = useTranslations('forecasting');
  const [hours, setHours] = useState('48');
  const [reason, setReason] = useState('');
  const save = useMutation({
    mutationFn: () => api.post(`/forecast/periods/${periodId}/reopen`, { hours: Number(hours), reason: reason.trim() || undefined }),
    onSuccess: () => { notify.success(t('reopened')); onDone(); },
    onError: (e) => notify.error(e),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={t('reopenTitle', { period: periodName })} description={t('reopenHint')} closeLabel={t('close')}
      footer={<Button variant="primary" disabled={save.isPending} onClick={() => save.mutate()}>{t('reopenConfirm')}</Button>}>
      <div className="flex flex-col gap-3">
        <Field label={t('reopenHours')}>{(id) => <Select id={id} value={hours} onValueChange={setHours} options={REOPEN_HOURS.map((h) => ({ value: String(h), label: t('hours', { count: h }) }))} />}</Field>
        <Field label={t('reopenReason')}>{(id) => <Input id={id} value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />}</Field>
      </div>
    </Dialog>
  );
}
