'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, Card, Field, Input, Select, Skeleton, Tabs, Tag, Textarea, cn } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import { TICKET_PRIORITIES, TICKET_STATUSES, useServiceAction, useServiceQuery } from './hooks';

type Queue = { id: string; name: string; assignmentMode: string; isDefault: boolean };
type Member = { memberId: string; name: string | null; email: string | null; skills: string[] };
type Policy = { id: string; name: string; milestones: { kind: string; minutes: number }[]; businessCalendarId: string | null; isActive: boolean };
type Calendar = { id: string; name: string; timeZone: string; isDefault: boolean; weekly: Record<string, [string, string][]>; holidaySetId: string | null };
type HolidaySet = { id: string; name: string; holidays: number };
type Holiday = { id: string; name: string; date: string };
type Macro = { id: string; name: string; changes: Record<string, string>; replyTemplate: string | null };

/** Minutes from "2h"/"90"/"1d" style input is not supported on purpose: the field is plain minutes. */
export const toMinutes = (v: string): number | null => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
};

function QueueMembers({ queue }: { queue: Queue }) {
  const t = useTranslations('service.admin');
  const q = useServiceQuery<Member[]>(`/ticket-queues/${queue.id}/members`);
  const [memberId, setMemberId] = useState('');
  const [skills, setSkills] = useState('');
  const add = useServiceAction(() => api.put(`/ticket-queues/${queue.id}/members`, { memberId, skills: skills.split(',').map((s) => s.trim()).filter(Boolean) }), { onDone: () => { setMemberId(''); setSkills(''); } });
  const remove = useServiceAction((id: string) => api.delete(`/ticket-queues/${queue.id}/members/${id}`));
  return (
    <div className="flex flex-col gap-2">
      <ul className="flex flex-col gap-1 text-sm">
        {q.data?.map((m) => (
          <li key={m.memberId} className="flex items-center gap-2">
            <span>{m.name ?? m.email ?? m.memberId}</span>
            {m.skills.map((s) => <Tag key={s}>{s}</Tag>)}
            <Button size="sm" variant="ghost" className="ml-auto" onClick={() => remove.mutate(m.memberId)}>{t('remove')}</Button>
          </li>
        ))}
      </ul>
      <div className="flex gap-2">
        <Input aria-label={t('memberId')} placeholder={t('memberId')} value={memberId} onChange={(e) => setMemberId(e.target.value.trim())} />
        <Input aria-label={t('skills')} placeholder={t('skills')} value={skills} onChange={(e) => setSkills(e.target.value)} />
        <Button disabled={!/^[0-9a-f-]{36}$/i.test(memberId)} onClick={() => add.mutate(undefined)}>{t('addMember')}</Button>
      </div>
    </div>
  );
}

function QueuesTab() {
  const t = useTranslations('service.admin');
  const q = useServiceQuery<Queue[]>('/records/ticketQueue?limit=100');
  const [name, setName] = useState('');
  const [mode, setMode] = useState('round_robin');
  const create = useServiceAction(() => api.post('/records/ticketQueue', { name, assignmentMode: mode }), { onDone: () => setName('') });
  return (
    <div className="flex flex-col gap-3 pt-3">
      {q.isLoading ? <Skeleton className="h-16" /> : q.data?.map((x) => (
        <Card key={x.id} className="flex flex-col gap-2">
          <div className="flex items-center gap-2"><strong>{x.name}</strong><Tag>{t(`modes.${x.assignmentMode}`)}</Tag>{x.isDefault && <Tag color="green">{t('default')}</Tag>}</div>
          <QueueMembers queue={x} />
        </Card>
      ))}
      <Card className="flex gap-2">
        <Input aria-label={t('queueName')} placeholder={t('queueName')} value={name} onChange={(e) => setName(e.target.value)} />
        <Select aria-label={t('assignment')} value={mode} onValueChange={setMode} options={['manual', 'round_robin', 'load_based'].map((m) => ({ value: m, label: t(`modes.${m}`) }))} />
        <Button variant="primary" disabled={!name.trim()} onClick={() => create.mutate(undefined)}>{t('addQueue')}</Button>
      </Card>
    </div>
  );
}

const fmtMin = (m: number) => (m % 1440 === 0 ? `${m / 1440}d` : m % 60 === 0 ? `${m / 60}h` : m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`);
const eyebrow = 'text-[11px] font-semibold uppercase tracking-[0.08em] text-slate';

function SlaTab() {
  const t = useTranslations('service.admin');
  const policies = useServiceQuery<Policy[]>('/sla-policies');
  const calendars = useServiceQuery<Calendar[]>('/business-hours/calendars');
  const [name, setName] = useState('');
  const [first, setFirst] = useState('60');
  const [resolution, setResolution] = useState('480');
  const [priority, setPriority] = useState('');
  const [cal, setCal] = useState('');
  const create = useServiceAction(
    () => api.post('/sla-policies', {
      name, businessCalendarId: cal || null, criteria: priority ? { priority: { eq: priority } } : {},
      milestones: [{ kind: 'first_response', minutes: toMinutes(first) }, { kind: 'resolution', minutes: toMinutes(resolution) }],
    }),
    { onDone: () => setName('') },
  );
  const toggle = useServiceAction((p: Policy) => api.patch(`/sla-policies/${p.id}`, { isActive: !p.isActive }));
  const calName = (id: string | null) => (calendars.data ?? []).find((c) => c.id === id)?.name ?? (calendars.data ?? []).find((c) => c.isDefault)?.name ?? '';
  return (
    <div className="flex flex-col gap-6 pt-4">
      <section className="flex flex-col gap-1.5">
        <span className={eyebrow}>{t('sla.eyebrow')}</span>
        <h2 className="m-0 text-[length:var(--k-type-title-size)] font-semibold leading-[1.15] tracking-[-0.025em]">{policies.data?.[0]?.name ?? t('tabs.sla')}</h2>
      </section>
      <section className="flex flex-col gap-2">
        <h3 className="m-0 text-[16px] font-semibold tracking-[-0.01em]">{t('sla.targets')}</h3>
        <p className="m-0 text-[13px] text-slate">{t('sla.targetsHint')}</p>
        <div className="flex flex-col">
          {policies.data?.map((p) => {
            const byKind = (k: string) => p.milestones.find((m) => m.kind === k);
            return (
              <div key={p.id} className={cn('grid grid-cols-[88px_repeat(3,minmax(0,1fr))_auto] items-center gap-4 border-b border-divider py-3', !p.isActive && 'opacity-60')}>
                <strong className="text-[14px] font-semibold">{p.name}</strong>
                {['first_response', 'next_response', 'resolution'].map((k) => (
                  <div key={k} className="flex flex-col gap-0.5">
                    <span className="text-[12px] text-slate">{t(`milestones.${k}`)}</span>
                    <span className="text-[14px] font-medium tabular-nums">{byKind(k) ? fmtMin(byKind(k)!.minutes) : '—'}</span>
                  </div>
                ))}
                <button type="button" onClick={() => toggle.mutate(p)} className="h-[30px] rounded-[8px] border border-ring-control px-2.5 text-[13px] font-medium">{p.isActive ? t('disable') : t('enable')}</button>
                <span className="col-span-5 -mt-1 text-[12px] text-slate">{t('sla.businessHours', { name: calName(p.businessCalendarId) })}</span>
              </div>
            );
          })}
        </div>
      </section>
      <section className="flex flex-col gap-2 rounded-[12px] p-4 shadow-[inset_0_0_0_1px_var(--k-ring)]">
        <h3 className="m-0 text-[16px] font-semibold tracking-[-0.01em]">{t('newPolicy')}</h3>
        <Field label={t('policyName')}>{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label={t('firstResponseMinutes')}>{(id) => <Input id={id} inputMode="numeric" value={first} onChange={(e) => setFirst(e.target.value)} />}</Field>
          <Field label={t('resolutionMinutes')}>{(id) => <Input id={id} inputMode="numeric" value={resolution} onChange={(e) => setResolution(e.target.value)} />}</Field>
        </div>
        <Field label={t('appliesToPriority')}>{(id) => <Select id={id} value={priority || 'any'} onValueChange={(v) => setPriority(v === 'any' ? '' : v)} options={[{ value: 'any', label: t('anyPriority') }, ...TICKET_PRIORITIES.map((p) => ({ value: p, label: p }))]} />}</Field>
        <Field label={t('calendar')}>{(id) => <Select id={id} value={cal || 'default'} onValueChange={(v) => setCal(v === 'default' ? '' : v)} options={[{ value: 'default', label: t('defaultCalendar') }, ...(calendars.data ?? []).map((c) => ({ value: c.id, label: c.name }))]} />}</Field>
        <div><Button variant="primary" disabled={!name.trim() || !toMinutes(first) || !toMinutes(resolution)} onClick={() => create.mutate(undefined)}>{t('addPolicy')}</Button></div>
      </section>
    </div>
  );
}

const toMin = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); return (h ?? 0) * 60 + (m ?? 0); };

function HoursTab() {
  const t = useTranslations('service.admin');
  const calendars = useServiceQuery<Calendar[]>('/business-hours/calendars');
  const sets = useServiceQuery<HolidaySet[]>('/business-hours/holiday-sets');
  const setId = sets.data?.[0]?.id ?? null;
  const year = new Date().getFullYear();
  const holidays = useServiceQuery<Holiday[]>(setId ? `/business-hours/holiday-sets/${setId}/holidays?year=${year}` : null);
  const [name, setName] = useState('');
  const [date, setDate] = useState('');
  const add = useServiceAction(() => api.post(`/business-hours/holiday-sets/${setId}/holidays`, { name, date }), { onDone: () => { setName(''); setDate(''); } });
  const remove = useServiceAction((id: string) => api.delete(`/business-hours/holiday-sets/${setId}/holidays/${id}`));
  return (
    <div className="flex flex-col gap-6 pt-4">
      {calendars.data?.map((c) => {
        const hours = Object.values(c.weekly).reduce((n, rs) => n + rs.reduce((a, [s, e]) => a + (toMin(e) - toMin(s)) / 60, 0), 0);
        return (
          <section key={c.id} className="flex flex-col gap-2">
            <span className={eyebrow}>{t('hours.eyebrow')}</span>
            <h2 className="m-0 text-[length:var(--k-type-title-size)] font-semibold leading-[1.15] tracking-[-0.025em]">{c.name}</h2>
            <p className="m-0 text-[14px] text-slate-strong">{c.timeZone}{c.isDefault ? ` · ${t('default')}` : ''}</p>
            <h3 className="mb-0 mt-3 text-[16px] font-semibold tracking-[-0.01em]">{t('hours.weekly')}</h3>
            <div className="flex flex-col">
              <div className="grid grid-cols-[110px_minmax(0,1fr)_140px] items-center gap-3 pb-1 font-mono text-[11px] text-slate"><span /><span className="flex justify-between">{['00', '06', '12', '18', '24'].map((h) => <span key={h}>{h}</span>)}</span><span /></div>
              {['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map((d) => {
                const rs = c.weekly[d] ?? [];
                return (
                  <div key={d} className="grid h-11 grid-cols-[110px_minmax(0,1fr)_140px] items-center gap-3 border-b border-divider">
                    <span className="text-[14px] font-medium">{t(`days.${d}`)}</span>
                    <span className="relative block h-2 rounded-[4px] bg-divider">
                      {rs.map(([s, e], i) => <span key={i} style={{ left: `${(toMin(s) / 1440) * 100}%`, width: `${((toMin(e) - toMin(s)) / 1440) * 100}%` }} className="absolute inset-y-0 rounded-[4px] bg-jade" />)}
                    </span>
                    <span className="text-[13px] tabular-nums text-slate-strong">{rs.length ? rs.map(([s, e]) => `${s} – ${e}`).join(', ') : t('closed')}</span>
                  </div>
                );
              })}
            </div>
            <p className="m-0 text-[12.5px] text-slate">{t('hours.summary', { hours: Math.round(hours * 10) / 10, zone: c.timeZone })}</p>
          </section>
        );
      })}
      <section className="flex flex-col gap-2">
        <h3 className="m-0 text-[16px] font-semibold tracking-[-0.01em]">{t('holidays', { year })}</h3>
        <ul className="m-0 flex list-none flex-col p-0">
          {holidays.data?.map((h) => (
            <li key={h.id} className="flex h-10 items-center gap-3 border-b border-divider text-[14px]"><time className="w-32 tabular-nums text-slate-strong">{h.date}</time><span className="font-medium">{h.name}</span><button type="button" onClick={() => remove.mutate(h.id)} className="ml-auto h-[26px] rounded-[7px] px-2 text-[12.5px] text-slate-strong hover:bg-surface-sunken">{t('remove')}</button></li>
          ))}
        </ul>
        <p className="m-0 text-[12.5px] text-slate">{t('movableHint')}</p>
        <div className="flex gap-2">
          <Input aria-label={t('holidayName')} placeholder={t('holidayName')} value={name} onChange={(e) => setName(e.target.value)} />
          <Input aria-label={t('holidayDate')} type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          <Button disabled={!name.trim() || !date || !setId} onClick={() => add.mutate(undefined)}>{t('addHoliday')}</Button>
        </div>
      </section>
    </div>
  );
}

function MacrosTab() {
  const t = useTranslations('service.admin');
  const q = useServiceQuery<Macro[]>('/macros');
  const [name, setName] = useState('');
  const [status, setStatus] = useState('');
  const [reply, setReply] = useState('');
  const create = useServiceAction(() => api.post('/macros', { name, changes: status ? { status } : {}, replyTemplate: reply || null }), { onDone: () => { setName(''); setReply(''); setStatus(''); } });
  const remove = useServiceAction((id: string) => api.delete(`/macros/${id}`));
  return (
    <div className="flex flex-col gap-3 pt-3">
      {q.data?.map((m) => (
        <Card key={m.id} className="flex items-center gap-2">
          <strong>{m.name}</strong>{m.changes.status && <Tag>{m.changes.status}</Tag>}
          <span className="truncate text-sm text-fg-muted">{m.replyTemplate}</span>
          <Button size="sm" variant="ghost" className="ml-auto" onClick={() => remove.mutate(m.id)}>{t('remove')}</Button>
        </Card>
      ))}
      <Card className="flex flex-col gap-2">
        <Field label={t('macroName')}>{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
        <Field label={t('setStatus')}>{(id) => <Select id={id} value={status || 'none'} onValueChange={(v) => setStatus(v === 'none' ? '' : v)} options={[{ value: 'none', label: t('noChange') }, ...TICKET_STATUSES.map((s) => ({ value: s, label: s }))]} />}</Field>
        <Field label={t('replyTemplate')} hint={t('mergeHint')}>{(id) => <Textarea id={id} rows={4} value={reply} onChange={(e) => setReply(e.target.value)} />}</Field>
        <div><Button variant="primary" disabled={!name.trim()} onClick={() => create.mutate(undefined)}>{t('addMacro')}</Button></div>
      </Card>
    </div>
  );
}

export function ServiceAdminPage() {
  const t = useTranslations('service.admin');
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4 p-6">
      <BreadcrumbSlot><span className="font-medium">{t('title')}</span></BreadcrumbSlot>
      <h1 className="text-xl font-semibold">{t('title')}</h1>
      <Tabs items={[
        { value: 'queues', label: t('tabs.queues'), content: <QueuesTab /> },
        { value: 'sla', label: t('tabs.sla'), content: <SlaTab /> },
        { value: 'hours', label: t('tabs.hours'), content: <HoursTab /> },
        { value: 'macros', label: t('tabs.macros'), content: <MacrosTab /> },
      ]} />
    </div>
  );
}
