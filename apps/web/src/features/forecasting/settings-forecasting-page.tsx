'use client';

import { userDateTimeFormat, userNumberFormat } from '@/lib/locale-defaults';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, ChevronDownIcon, EmptyState, Skeleton, Switch, cn } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import type { FieldMetadata, ItemResponse } from '@/lib/contracts';
import { useFormat } from '@/lib/preferences';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';
import { useObjectMeta } from '@/features/objects/use-object';
import { Initials, Seg } from '@/features/relay/relay-ui';
import { sales } from '@/features/sales/api';
import { SaveBar, SettingsCard, SettingsPage } from '@/features/settings/chrome';
import { useMyProfile } from '@/features/settings/profile/use-profile';
import { AsideCard, Labelled, LabelledSelect, YouInput } from '@/features/settings/you-ui';

export type ForecastSettings = {
  stageMap: Record<string, string>; amountField: string; dateField: string; ownerField: string; periodKind: 'QUARTER' | 'PERIOD';
  lockWeekday: number; lockTime: string; lockWeeksBeforeEnd: number; lockTimeZone: string; reminderHours: number;
  allowOwnSubmission: boolean; allowAdjustments: boolean; showQuotas: boolean;
};
type Accuracy = { expectedMinor: number; actualMinor: number; pct: number | null; members: number };
type Period = { id: string; name: string; startsOn: string; endsOn: string };
type Quota = { memberId: string; name: string; quota: number | null };
type Forecast = { rows: unknown[]; submissions: { memberId: string }[]; lock: { lockAt: string; locked: boolean }; totals: { quota: number } };

const CATEGORIES = ['CLOSED', 'COMMIT', 'BEST_CASE', 'PIPELINE'] as const;
const HOURS = [24, 48, 72, 96];

/** Which parts of the form differ from what is saved: translation keys, in the order the page shows them. */
export function settingsChanges(saved: ForecastSettings, now: ForecastSettings): string[] {
  const out: string[] = [];
  if (saved.periodKind !== now.periodKind) out.push('period');
  if (saved.amountField !== now.amountField) out.push('amount');
  if (JSON.stringify(saved.stageMap) !== JSON.stringify(now.stageMap)) out.push('categories');
  if (saved.lockWeekday !== now.lockWeekday || saved.lockTime !== now.lockTime || saved.lockWeeksBeforeEnd !== now.lockWeeksBeforeEnd) out.push('lock');
  if (saved.reminderHours !== now.reminderHours) out.push('reminder');
  if (saved.allowOwnSubmission !== now.allowOwnSubmission || saved.allowAdjustments !== now.allowAdjustments || saved.showQuotas !== now.showQuotas) out.push('who');
  return out;
}

/** The weekday and clock time `hours` before the lock moment (the weekday wraps backwards over the week). */
export function reminderMoment(weekday: number, time: string, hours: number): { weekday: number; time: string } {
  const [h, m] = time.split(':').map(Number);
  const total = (weekday * 24 * 60 + (h ?? 0) * 60 + (m ?? 0) - hours * 60 + 7 * 24 * 60 * 10) % (7 * 24 * 60);
  const hh = Math.floor((total % 1440) / 60);
  const mm = total % 60;
  return { weekday: Math.floor(total / 1440), time: `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}` };
}

/** Whole days and hours from `now` until `iso`; null once it has passed. */
export function untilLock(iso: string, now: Date): { days: number; hours: number } | null {
  const ms = new Date(iso).getTime() - now.getTime();
  if (ms <= 0) return null;
  return { days: Math.floor(ms / 86_400_000), hours: Math.floor((ms % 86_400_000) / 3_600_000) };
}

/** Settings > Forecasting: how forecasts are counted, who submits, and when each week locks. */
export function SettingsForecastingPage() {
  const t = useTranslations('forecasting');
  const d = useTranslations('dataSettings.forecasting');
  const f = useFormat();
  const locale = useLocale();
  const qc = useQueryClient();
  const profile = useMyProfile();
  const isAdmin = profile.data?.permissionFlags.includes('REVENUE_ADMIN') ?? false;
  const settings = useQuery({ queryKey: qk(getTenant(), 'forecast', 'settings'), enabled: isAdmin, queryFn: async () => (await api.get<ItemResponse<ForecastSettings>>('/forecast/settings')).data });
  const deal = useObjectMeta('opportunity');
  const pipelines = useQuery({ queryKey: qk(getTenant(), 'sales', 'pipelines', 'all'), enabled: isAdmin, queryFn: () => sales.pipelines(true) });
  const [form, setForm] = useState<ForecastSettings | null>(null);
  const [mapOpen, setMapOpen] = useState(false);
  useEffect(() => { if (settings.data) setForm(settings.data); }, [settings.data]);
  const kind = (form ?? settings.data)?.periodKind ?? 'QUARTER';
  const period = useQuery({ queryKey: qk(getTenant(), 'fiscal', 'current', kind), enabled: isAdmin, queryFn: async () => (await api.get<ItemResponse<Period>>('/fiscal/current', { query: { kind } })).data, retry: false });
  const forecast = useQuery({ queryKey: qk(getTenant(), 'forecast', 'week', period.data?.id), enabled: !!period.data?.id, queryFn: async () => (await api.get<ItemResponse<Forecast>>('/forecast', { query: { periodId: period.data!.id } })).data });
  const quotas = useQuery({ queryKey: qk(getTenant(), 'forecast', 'quotas', period.data?.id), enabled: !!period.data?.id, queryFn: async () => (await api.get<{ data: Quota[] }>(`/forecast/quotas/${period.data!.id}`)).data });

  const accuracy = useQuery({ queryKey: qk(getTenant(), 'forecast', 'accuracy', period.data?.id), enabled: !!period.data?.id, queryFn: async () => (await api.get<ItemResponse<Accuracy>>('/forecast/accuracy', { query: { periodId: period.data!.id } })).data });
  const fileRef = useRef<HTMLInputElement>(null);
  const importQuotas = useMutation({
    mutationFn: async (file: File) => (await api.post<ItemResponse<{ created: number; updated: number }>>(`/forecast/quotas/${period.data!.id}/import`, { csv: await file.text() })).data,
    onSuccess: (r) => { void qc.invalidateQueries({ queryKey: qk(getTenant(), 'forecast') }); notify.success(d('quotas.imported', { created: r.created, updated: r.updated })); },
    onError: (e) => notify.error(e),
  });

  const saved = settings.data;
  const changes = form && saved ? settingsChanges(saved, form) : [];
  const valid = !!form && /^([01]\d|2[0-3]):[0-5]\d$/.test(form.lockTime) && Number.isInteger(form.lockWeeksBeforeEnd) && form.lockWeeksBeforeEnd >= 0 && form.lockWeeksBeforeEnd <= 52;
  const save = useMutation({
    mutationFn: () => api.put('/forecast/settings', { ...form, lockTimeZone: form?.lockTimeZone ?? f.timeZone }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: qk(getTenant(), 'forecast') }); notify.success(t('settings.saved')); },
    onError: (e) => notify.error(e),
  });
  const patch = (p: Partial<ForecastSettings>) => setForm((x) => (x ? { ...x, ...p } : x));

  const days = Array.from({ length: 7 }, (_, i) => userDateTimeFormat(locale, { weekday: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2023, 0, 1 + i))));
  const short = Array.from({ length: 7 }, (_, i) => userDateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(2023, 0, 1 + i))));
  const tz = form ? userDateTimeFormat(locale, { timeZone: form.lockTimeZone, timeZoneName: 'short' }).formatToParts(new Date()).find((p) => p.type === 'timeZoneName')?.value ?? form.lockTimeZone : '';

  const amountFields = useMemo<FieldMetadata[]>(() => (deal.data?.fields ?? []).filter((x) => x.isActive !== false && (x.type === 'CURRENCY' || x.apiName === form?.amountField)), [deal.data, form?.amountField]);
  const stageName = (key: string) => pipelines.data?.flatMap((p) => p.stages).find((s) => s.key === key)?.name ?? key;
  const stagesIn = (cat: string) => Object.entries(form?.stageMap ?? {}).filter(([, c]) => c === cat).map(([k]) => stageName(k));

  const lockMoment = form ? { weekday: form.lockWeekday, time: form.lockTime } : null;
  const remind = form ? reminderMoment(form.lockWeekday, form.lockTime, form.reminderHours) : null;
  // The strip is Monday to Friday; weekend days appear only when a lock or reminder lands on one.
  const order = [1, 2, 3, 4, 5, 6, 0].filter((w) => (w >= 1 && w <= 5) || w === lockMoment?.weekday || w === remind?.weekday);
  const left = forecast.data ? untilLock(forecast.data.lock.lockAt, new Date()) : null;
  const submitted = forecast.data?.submissions.length ?? 0;
  const reps = forecast.data?.rows.length ?? 0;
  const money = (minor: number | null) => (minor === null ? '—' : userNumberFormat(locale, { style: 'currency', currency: f.currency, currencyDisplay: 'narrowSymbol', maximumFractionDigits: 0 }).format(minor / 100));

  return (
    <SettingsPage
      wide title={t('settings.title')} description={d('description')}
      aside={isAdmin && form ? (
        <>
          <AsideCard title={d('week.title')}>
            <dl className="m-0 grid grid-cols-[1fr_auto] gap-y-3 text-[14px]">
              <dt className="text-slate">{d('week.submitted')}</dt><dd className="m-0 text-right font-medium tabular-nums">{forecast.data ? d('week.of', { n: submitted, total: reps }) : '—'}</dd>
              <dt className="text-slate">{d('week.locksIn')}</dt><dd className="m-0 text-right font-medium tabular-nums">{forecast.data ? (forecast.data.lock.locked ? d('week.locked') : left ? d('week.in', { days: left.days, hours: left.hours }) : '—') : '—'}</dd>
              <dt className="text-slate">{d('week.accuracy')}</dt><dd className="m-0 text-right font-medium tabular-nums">{accuracy.data?.pct != null ? d('week.accuracyPct', { pct: accuracy.data.pct }) : <span className="font-normal text-slate">{d('week.notYet')}</span>}</dd>
            </dl>
          </AsideCard>
          <AsideCard title={period.data ? d('quotas.title', { period: period.data.name }) : d('quotas.titleNone')}>
            {period.isError ? <p className="m-0 text-[13px] text-slate">{d('quotas.noCalendar')}</p> : (
              <>
                <p className="m-0 text-[13px] text-slate">{d('quotas.total', { total: money(forecast.data?.totals.quota ?? null) })}</p>
                <ul className="m-0 flex list-none flex-col p-0">
                  {(quotas.data ?? []).filter((q) => q.quota !== null).map((q) => (
                    <li key={q.memberId} className="flex items-center gap-3 border-t border-divider py-3 text-[14px] first:border-t-0">
                      <Initials name={q.name} /><span className="min-w-0 flex-1 truncate">{q.name}</span><span className="font-semibold tabular-nums">{money(q.quota)}</span>
                    </li>
                  ))}
                  {quotas.data && quotas.data.every((q) => q.quota === null) ? <li className="text-[13px] text-slate">{d('quotas.none')}</li> : null}
                </ul>
                <div className="flex flex-col items-start gap-2">
                  <p className="m-0 text-[12px] text-slate">{d('quotas.import')}</p>
                  <input ref={fileRef} type="file" accept=".csv,text/csv" className="hidden" aria-label={d('quotas.importFile')} onChange={(e) => { const x = e.target.files?.[0]; e.target.value = ''; if (x) importQuotas.mutate(x); }} />
                  <Button variant="secondary" size="sm" disabled={importQuotas.isPending || !period.data} onClick={() => fileRef.current?.click()}>{d('quotas.importButton')}</Button>
                </div>
              </>
            )}
          </AsideCard>
        </>
      ) : undefined}
    >
      {profile.isPending || (isAdmin && !form) ? <Skeleton className="h-64 w-full" /> : !isAdmin ? (
        <EmptyState title={t('settings.adminOnly')} />
      ) : form ? (
        <>
          <SettingsCard>
            <div className="grid grid-cols-[220px_minmax(0,1fr)] gap-8 border-t border-divider p-6 first:border-t-0 max-md:grid-cols-1 max-md:gap-4">
              <div className="flex flex-col gap-1"><h2 className="m-0 text-[14px] font-semibold">{d('periods.title')}</h2><p className="m-0 text-[13px] leading-normal text-slate">{d('periods.hint')}</p></div>
              <div className="flex flex-col gap-4">
                <Seg label={d('periods.title')} size={32} value={form.periodKind === 'PERIOD' ? 'PERIOD' : 'QUARTER'} onChange={(v) => patch({ periodKind: v })} options={[{ value: 'PERIOD', label: d('periods.monthly') }, { value: 'QUARTER', label: d('periods.quarterly') }]} />
                <LabelledSelect label={d('periods.by')} hint={d('periods.byHint')} value={form.amountField} onValueChange={(v) => patch({ amountField: v })} options={amountFields.map((x) => ({ value: x.apiName, label: d('periods.amountIn', { field: x.label }) }))} />
              </div>
            </div>

            <div className="grid grid-cols-[220px_minmax(0,1fr)] gap-8 border-t border-divider p-6 max-md:grid-cols-1 max-md:gap-4">
              <div className="flex flex-col gap-1"><h2 className="m-0 text-[14px] font-semibold">{d('categories.title')}</h2><p className="m-0 text-[13px] leading-normal text-slate">{d('categories.hint')}</p></div>
              <div className="flex flex-col gap-2">
                {CATEGORIES.map((c) => (
                  <div key={c} className="grid grid-cols-[120px_minmax(0,1fr)] items-center gap-3 rounded-[8px] bg-surface-sunken px-4 py-3 text-[14px]">
                    <b className="font-semibold">{d(`categories.names.${c}`)}</b>
                    <span className="text-slate-strong">{stagesIn(c).length ? d('categories.stages', { names: stagesIn(c).join(', ') }) : d('categories.noStages')}</span>
                  </div>
                ))}
                <button type="button" aria-expanded={mapOpen} onClick={() => setMapOpen(!mapOpen)} className="inline-flex items-center gap-1 self-start text-[13px] font-semibold text-jade-link hover:underline">
                  <ChevronDownIcon size={12} className={cn('transition-transform', !mapOpen && '-rotate-90')} />{d('categories.edit')}
                </button>
                {mapOpen ? (
                  <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
                    {Object.keys(form.stageMap).map((k) => (
                      <LabelledSelect key={k} label={stageName(k)} value={form.stageMap[k]!} onValueChange={(v) => patch({ stageMap: { ...form.stageMap, [k]: v } })} options={[...CATEGORIES, 'OMITTED'].map((c) => ({ value: c, label: c === 'OMITTED' ? d('categories.names.OMITTED') : d(`categories.names.${c}`) }))} />
                    ))}
                  </div>
                ) : null}
              </div>
            </div>

            <div className="grid grid-cols-[220px_minmax(0,1fr)] gap-8 border-t border-divider p-6 max-md:grid-cols-1 max-md:gap-4">
              <div className="flex flex-col gap-1"><h2 className="m-0 text-[14px] font-semibold">{d('who.title')}</h2><p className="m-0 text-[13px] leading-normal text-slate">{d('who.hint')}</p></div>
              <div className="flex flex-col gap-4">
                {([['own', 'allowOwnSubmission'], ['adjust', 'allowAdjustments'], ['quota', 'showQuotas']] as const).map(([k, key]) => (
                  <div key={k} className="flex items-start gap-4">
                    <div className="flex min-w-0 flex-1 flex-col gap-px"><span className="text-[14px] font-medium">{d(`who.${k}`)}</span><span className="text-[13px] text-slate">{d(`who.${k}Hint`)}</span></div>
                    <Switch checked={form[key]} onCheckedChange={(on) => patch({ [key]: on })} aria-label={d(`who.${k}`)} />
                  </div>
                ))}
              </div>
            </div>
          </SettingsCard>

          <SettingsCard>
            <div className="grid grid-cols-[220px_minmax(0,1fr)] gap-8 p-6 max-md:grid-cols-1 max-md:gap-4">
              <div className="flex flex-col gap-1"><h2 className="m-0 text-[14px] font-semibold">{d('lock.title')}</h2><p className="m-0 text-[13px] leading-normal text-slate">{d('lock.hint')}</p></div>
              <div className="flex flex-col gap-4">
                <div className="grid grid-cols-3 gap-3 max-sm:grid-cols-1">
                  <LabelledSelect label={t('settings.weekday')} value={String(form.lockWeekday)} onValueChange={(v) => patch({ lockWeekday: Number(v) })} options={days.map((n, i) => ({ value: String(i), label: n }))} />
                  <Labelled label={t('settings.time')} hint={tz}>{(id) => <YouInput id={id} type="time" value={form.lockTime} onChange={(e) => patch({ lockTime: e.target.value })} />}</Labelled>
                  <LabelledSelect label={d('lock.remind')} value={String(form.reminderHours)} onValueChange={(v) => patch({ reminderHours: Number(v) })} options={[...new Set([...HOURS, form.reminderHours])].sort((a, b) => a - b).map((h) => ({ value: String(h), label: d('lock.hoursBefore', { n: h }) }))} />
                </div>
                <Labelled label={t('settings.weeksBefore')} hint={t('settings.explain', { weeks: form.lockWeeksBeforeEnd })} className="max-w-xs" error={form.lockWeeksBeforeEnd > 52 ? t('settings.weeksBefore') : undefined}>
                  {(id) => <YouInput id={id} inputMode="numeric" value={String(form.lockWeeksBeforeEnd)} onChange={(e) => patch({ lockWeeksBeforeEnd: Number(e.target.value.replace(/\D/g, '') || 0) })} />}
                </Labelled>
                <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${order.length}, minmax(0, 1fr))` }} aria-label={d('lock.strip')}>
                  {order.map((w) => {
                    const isLock = w === lockMoment?.weekday;
                    const isRemind = w === remind?.weekday && !isLock;
                    return (
                      <div key={w} className={cn('flex min-h-[100px] flex-col gap-1 rounded-[8px] p-3 text-[12px] leading-snug', isLock ? 'bg-jade-tint text-jade-text shadow-[inset_0_0_0_2px_var(--k-jade)]' : isRemind ? 'bg-champagne-tint text-champagne-text' : 'bg-surface-sunken text-slate')}>
                        <b className="text-[13px] font-semibold text-ink">{short[w]}</b>
                        {isLock ? <span>{d('lock.locks', { time: form.lockTime, tz })}</span> : null}
                        {isRemind ? <span>{d('lock.reminder', { time: remind!.time, hours: form.reminderHours })}</span> : null}
                      </div>
                    );
                  })}
                </div>
                <div className="flex items-start gap-4">
                  <div className="flex min-w-0 flex-1 flex-col gap-px"><span className="text-[14px] font-medium">{d('lock.reopen')}</span><span className="text-[13px] text-slate">{d('lock.reopenHint')}</span></div>
                  <Switch checked disabled onCheckedChange={() => undefined} aria-label={d('lock.reopen')} />
                </div>
              </div>
            </div>
          </SettingsCard>
          <SaveBar
            dirty={changes.length > 0} saving={save.isPending}
            summary={changes.map((c) => d(`changes.${c}`)).join(', ')}
            onDiscard={() => settings.data && setForm(settings.data)}
            onSave={() => { if (valid) save.mutate(); }}
          />
        </>
      ) : null}
    </SettingsPage>
  );
}
