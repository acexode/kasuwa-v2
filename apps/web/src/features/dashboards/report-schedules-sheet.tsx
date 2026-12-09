'use client';

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Button, DropdownMenu, EmptyState, MoreIcon, PlusIcon, SendIcon, Select, Sheet, SkeletonRows, Switch } from '@kasuwa/ui';
import { useFormat } from '@/lib/preferences';
import { notify } from '@/shell/notify';
import { useConfirm } from '@/shell/confirm';
import { Pill, Seg, relRowBtn } from '@/features/relay/relay-ui';
import { Labelled, YouInput, selectCls } from '@/features/settings/you-ui';
import { TokenChip } from '@/features/settings/ws-ui';
import { defaultCadence, parseCron, timeLabel, toCron, type Cadence } from './cadence';
import type { ReportSchedule } from './report-schedules.fixtures';
import { useReportScheduleActions, useReportSchedules } from './use-report-schedules';

const ZONES = ['Africa/Lagos', 'Africa/Accra', 'Africa/Nairobi', 'UTC'];
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const FORMATS = ['PDF', 'XLSX', 'CSV'] as const;
const TIMES = Array.from({ length: 48 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`);

function useWords() {
  const t = useTranslations('w24a.sched');
  const locale = useLocale();
  const weekday = (d: number) => new Intl.DateTimeFormat(locale, { weekday: 'long' }).format(new Date(2024, 0, 7 + d));
  const words = (cron: string) => {
    const c = parseCron(cron);
    if (!c) return cron;
    if (c.freq === 'daily') return t('everyDay', { time: timeLabel(c) });
    if (c.freq === 'weekly') return t('everyWeek', { day: weekday(c.weekday), time: timeLabel(c) });
    return t('everyMonth', { day: c.day, time: timeLabel(c) });
  };
  return { weekday, words };
}

function NewScheduleForm({ dashboardId, onDone }: { dashboardId: string; onDone: () => void }) {
  const t = useTranslations('w24a.sched');
  const { weekday } = useWords();
  const { create } = useReportScheduleActions();
  const [cad, setCad] = useState<Cadence>(defaultCadence);
  const [tz, setTz] = useState(ZONES[0]!);
  const [format, setFormat] = useState<ReportSchedule['format']>('PDF');
  const [people, setPeople] = useState<string[]>([]);
  const [draft, setDraft] = useState('');
  const commit = () => {
    const v = draft.trim().replace(/,$/, '');
    if (EMAIL.test(v) && !people.includes(v)) { setPeople([...people, v]); setDraft(''); }
  };
  const submit = () => create.mutate({ targetType: 'DASHBOARD', targetId: dashboardId, cron: toCron(cad), tz, recipients: people, format, isActive: true }, { onSuccess: () => { notify.success(t('created')); onDone(); } });
  const setTime = (v: string) => { const [h, m] = v.split(':').map(Number); if (h !== undefined && m !== undefined && !Number.isNaN(h)) setCad({ ...cad, hour: h, minute: m ?? 0 }); };
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-2">
        <span className="text-[13px] font-medium">{t('repeats')}</span>
        <Seg label={t('repeats')} value={cad.freq} onChange={(freq) => setCad({ ...cad, freq })} size={32} className="!flex w-full [&>button]:flex-1 [&>button]:justify-center"
          options={[{ value: 'daily', label: t('daily') }, { value: 'weekly', label: t('weekly') }, { value: 'monthly', label: t('monthly') }]} />
      </div>
      <div className="grid grid-cols-2 gap-4">
        {cad.freq === 'weekly' ? <Labelled label={t('onDay')}>{(id) => <Select id={id} className={selectCls} value={String(cad.weekday)} onValueChange={(v) => setCad({ ...cad, weekday: Number(v) })} options={[1, 2, 3, 4, 5, 6, 0].map((d) => ({ value: String(d), label: weekday(d) }))} />}</Labelled> : null}
        {cad.freq === 'monthly' ? <Labelled label={t('onDate')}>{(id) => <Select id={id} className={selectCls} value={String(cad.day)} onValueChange={(v) => setCad({ ...cad, day: Number(v) })} options={Array.from({ length: 28 }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }))} />}</Labelled> : null}
        <Labelled label={t('at')}>{(id) => <Select id={id} className={selectCls} value={timeLabel(cad)} onValueChange={setTime} options={TIMES.map((x) => ({ value: x, label: x }))} />}</Labelled>
        <Labelled label={t('zone')}>{(id) => <Select id={id} className={selectCls} value={tz} onValueChange={setTz} options={ZONES.map((z) => ({ value: z, label: z }))} />}</Labelled>
      </div>
      <div className="flex flex-col gap-2">
        <span className="text-[13px] font-medium">{t('sendTo')}</span>
        <div className="flex flex-wrap items-center gap-2">
          {people.map((p) => <TokenChip key={p} onRemove={() => setPeople(people.filter((x) => x !== p))} removeLabel={t('removePerson', { email: p })}>{p}</TokenChip>)}
        </div>
        <div className="flex items-center gap-2">
            <YouInput aria-label={t('sendTo')} type="email" placeholder="name@company.ng" value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); commit(); } }} />
            <Button disabled={!EMAIL.test(draft.trim())} onClick={commit}>{t('add')}</Button>
        </div>
        <span className="text-[12px] text-slate">{t('sendToHint')}</span>
      </div>
      <div className="flex flex-col gap-2">
        <span className="text-[13px] font-medium">{t('format')}</span>
        <Seg label={t('format')} value={format} onChange={setFormat} size={32} className="!flex w-full [&>button]:flex-1 [&>button]:justify-center" options={FORMATS.map((f) => ({ value: f, label: f }))} />
      </div>
      <div className="flex justify-end gap-2 border-t border-divider pt-4">
        <button type="button" className="inline-flex h-9 items-center rounded-nav px-3 text-[14px] font-medium text-slate-strong hover:bg-seg-track" onClick={onDone}>{t('cancel')}</button>
        <Button variant="primary" disabled={people.length === 0} loading={create.isPending} onClick={submit}>{t('create')}</Button>
      </div>
    </div>
  );
}

/** Scheduled emails for one dashboard: list, create, pause, "send now". Opens from the dashboard's menu and from the dashboard itself. */
export function ReportSchedulesSheet({ dashboardId, dashboardTitle, open, onOpenChange }: { dashboardId: string; dashboardTitle: string; open: boolean; onOpenChange: (o: boolean) => void }) {
  const t = useTranslations('w24a.sched');
  const f = useFormat();
  const confirm = useConfirm();
  const { words } = useWords();
  const q = useReportSchedules(dashboardId, open);
  const { toggle, sendNow, remove } = useReportScheduleActions();
  const [creating, setCreating] = useState(false);
  const list = q.data ?? [];
  const close = (o: boolean) => { if (!o) setCreating(false); onOpenChange(o); };

  return (
    <Sheet open={open} onOpenChange={close} title={t('title')} subtitle={t('subtitle', { name: dashboardTitle })} closeLabel={t('close')} className="!max-w-[520px]"
      headerActions={!creating && list.length > 0 ? <button type="button" className={relRowBtn} onClick={() => setCreating(true)}><PlusIcon size={14} aria-hidden />{t('new')}</button> : undefined}>
      <div className="flex flex-col gap-4 p-6">
        {creating ? <NewScheduleForm dashboardId={dashboardId} onDone={() => setCreating(false)} /> : q.isPending ? <SkeletonRows count={3} /> : list.length === 0 ? (
          <EmptyState title={t('emptyTitle')} description={t('emptyHint')} action={<Button variant="primary" leftIcon={<PlusIcon size={14} />} onClick={() => setCreating(true)}>{t('new')}</Button>} />
        ) : (
          <ul className="m-0 flex list-none flex-col gap-3 p-0">
            {list.map((s) => (
              <li key={s.id} className="flex flex-col gap-3 rounded-card bg-surface p-4 shadow-[0_0_0_1px_var(--k-ring)]">
                <div className="flex items-start gap-3">
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="text-[14px] font-semibold">{words(s.cron)}</span>
                    <span className="truncate text-[13px] text-slate" title={s.recipients.join(', ')}>{t('to', { people: s.recipients.join(', ') })}</span>
                  </div>
                  <Pill tone="neutral">{s.format}</Pill>
                  <DropdownMenu align="end" trigger={<button type="button" aria-label={t('menuFor', { when: words(s.cron) })} className="inline-flex size-8 flex-none items-center justify-center rounded-nav text-slate outline-none hover:bg-seg-track focus-visible:ring-2 focus-visible:ring-focus"><MoreIcon size={18} /></button>}
                    items={[{ label: t('delete'), danger: true, onSelect: async () => { if (await confirm({ title: t('deleteConfirm'), confirmLabel: t('delete'), danger: true })) remove.mutate(s.id); } }]} />
                </div>
                <div className="flex flex-wrap items-center gap-3 border-t border-divider pt-3">
                  <label className="inline-flex items-center gap-2 text-[13px] text-slate-strong">
                    <Switch checked={s.isActive} onCheckedChange={(v) => toggle.mutate({ id: s.id, isActive: v })} aria-label={t('active', { when: words(s.cron) })} />
                    {s.isActive ? t('on') : t('paused')}
                  </label>
                  <span className="text-[12px] text-slate">{s.lastRunAt ? t('lastSent', { when: f.relative(s.lastRunAt) }) : t('neverSent')}</span>
                  <button type="button" className={`${relRowBtn} ml-auto`} disabled={sendNow.isPending} onClick={() => sendNow.mutate(s.id, { onSuccess: () => notify.success(t('sent', { count: s.recipients.length })) })}><SendIcon size={14} aria-hidden />{t('sendNow')}</button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Sheet>
  );
}
