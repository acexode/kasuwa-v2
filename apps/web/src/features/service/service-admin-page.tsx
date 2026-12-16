'use client';

import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { Button, Card, DatePicker, Field, Input, Select, Skeleton, Tabs, Tag, Textarea, cn } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { useFormat, usePreferences } from '@/lib/preferences';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import { TICKET_STATUSES, useServiceAction, useServiceQuery } from './hooks';
import { HoursPreviewCard } from './hours-preview';

type Queue = { id: string; name: string; assignmentMode: string; isDefault: boolean };
type Member = { memberId: string; name: string | null; email: string | null; skills: string[] };
type Policy = { id: string; name: string; milestones: { kind: string; minutes: number; byPriority?: Record<string, number> }[]; businessCalendarId: string | null; isActive: boolean };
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

/** "15m", "1h", "2h 30m", "1d" or plain minutes. Anything else is rejected. */
export function parseDuration(v: string): number | null {
  const s = v.trim().toLowerCase();
  if (/^\d+$/.test(s)) return Number(s) > 0 ? Number(s) : null;
  const m = /^(?:(\d+)\s*d)?\s*(?:(\d+)\s*h)?\s*(?:(\d+)\s*m)?$/.exec(s);
  if (!m || (!m[1] && !m[2] && !m[3])) return null;
  const total = Number(m[1] ?? 0) * 1440 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
  return total > 0 ? total : null;
}

const KINDS = ['first_response', 'next_response', 'resolution'] as const;
type Draft = Record<string, Record<string, string>>; // priority -> kind -> text

function draftOf(p: Policy & { milestones: { kind: string; minutes: number; byPriority?: Record<string, number> }[] }): Draft {
  const d: Draft = {};
  for (const pr of ['urgent', 'high', 'normal', 'low']) {
    d[pr] = {};
    for (const k of KINDS) {
      const m = p.milestones.find((x) => x.kind === k);
      d[pr]![k] = m ? fmtMin(m.byPriority?.[pr] ?? m.minutes) : '';
    }
  }
  return d;
}

function SaveBar({ dirty, onDiscard, onSave, saving, label }: { dirty: boolean; onDiscard: () => void; onSave: () => void; saving: boolean; label: string }) {
  const t = useTranslations('service.admin');
  return (
    <div className="flex items-center gap-2">
      {dirty && <span className="text-[13px] text-champagne-text">{t('unsaved')}</span>}
      <button type="button" disabled={!dirty} onClick={onDiscard} className="h-8 rounded-[10px] px-3 text-[13.5px] font-medium text-slate-strong disabled:opacity-50">{t('discard')}</button>
      <button type="button" disabled={!dirty || saving} onClick={onSave} className="inline-flex h-8 items-center gap-2 rounded-[10px] bg-jade px-3 text-[13.5px] font-semibold text-fg-on-primary shadow-[inset_0_1px_0_rgb(255_255_255/0.18)] disabled:opacity-50">{label}<span className="font-mono text-[11px] font-medium opacity-70">⌘S</span></button>
    </div>
  );
}

function SlaTab() {
  const t = useTranslations('service.admin');
  const policies = useServiceQuery<(Policy & { milestones: { kind: string; minutes: number; byPriority?: Record<string, number> }[] })[]>('/sla-policies');
  const calendars = useServiceQuery<Calendar[]>('/business-hours/calendars');
  const [sel, setSel] = useState<string | null>(null);
  const policy = policies.data?.find((p) => p.id === sel) ?? policies.data?.[0];
  const [draft, setDraft] = useState<Draft | null>(null);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [first, setFirst] = useState('60');
  const [resolution, setResolution] = useState('480');
  const create = useServiceAction(
    () => api.post('/sla-policies', { name, criteria: {}, milestones: [{ kind: 'first_response', minutes: toMinutes(first) }, { kind: 'resolution', minutes: toMinutes(resolution) }] }),
    { onDone: () => { setName(''); setAdding(false); } },
  );
  const toggle = useServiceAction((p: Policy) => api.patch(`/sla-policies/${p.id}`, { isActive: !p.isActive }));
  const current = draft ?? (policy ? draftOf(policy) : null);
  const dirty = draft !== null;
  const bad = current ? Object.values(current).some((r) => Object.values(r).some((v) => v && !parseDuration(v))) : false;
  const save = useServiceAction(() => {
    const milestones = KINDS.flatMap((k) => {
      const byPriority: Record<string, number> = {};
      for (const pr of ['urgent', 'high', 'normal', 'low']) { const m = parseDuration(current![pr]![k] ?? ''); if (m) byPriority[pr] = m; }
      const existing = policy!.milestones.find((x) => x.kind === k);
      if (!existing && !Object.keys(byPriority).length) return [];
      return [{ kind: k, minutes: existing?.minutes ?? byPriority.normal ?? Object.values(byPriority)[0]!, byPriority }];
    });
    return api.patch(`/sla-policies/${policy!.id}`, { milestones });
  }, { onDone: () => setDraft(null) });
  const cal = (calendars.data ?? []).find((c) => c.id === policy?.businessCalendarId) ?? (calendars.data ?? []).find((c) => c.isDefault);
  const edit = (pr: string, k: string, v: string) => setDraft((d) => ({ ...(d ?? draftOf(policy!)), [pr]: { ...(d ?? draftOf(policy!))[pr]!, [k]: v } }));
  return (
    <div className="flex flex-col gap-6 pt-4">
      <section className="flex flex-wrap items-start gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <span className={eyebrow}>{t('sla.eyebrow')}</span>
          <h2 className="m-0 text-[length:var(--k-type-title-size)] font-semibold leading-[1.15] tracking-[-0.025em]">{policy?.name ?? t('tabs.sla')}</h2>
          {policy && <p className="m-0 text-[14px] text-slate-strong">{t('sla.meta', { count: policy.milestones.length })}</p>}
        </div>
        {policy && <SaveBar dirty={dirty} saving={save.isPending} onDiscard={() => setDraft(null)} onSave={() => !bad && save.mutate(undefined)} label={t('sla.save')} />}
      </section>
      {(policies.data?.length ?? 0) > 1 && (
        <div role="tablist" aria-label={t('tabs.sla')} className="flex gap-4 border-b border-divider">
          {policies.data!.map((p) => (
            <button key={p.id} role="tab" aria-selected={p.id === policy?.id} type="button" onClick={() => { setSel(p.id); setDraft(null); }} className={cn('h-9 text-[14px]', p.id === policy?.id ? 'font-semibold shadow-[inset_0_-2px_0_var(--k-jade)]' : 'font-medium text-slate-strong')}>{p.name}</button>
          ))}
        </div>
      )}
      {policy && current && (
        <section className="flex flex-col gap-2">
          <h3 className="m-0 text-[16px] font-semibold tracking-[-0.01em]">{t('sla.targets')}</h3>
          <p className="m-0 text-[13px] text-slate">{t('sla.targetsHint')}</p>
          <div className="flex flex-col">
            {['urgent', 'high', 'normal', 'low'].map((pr) => (
              <div key={pr} className="grid grid-cols-[88px_repeat(3,minmax(0,1fr))_minmax(0,1fr)] items-center gap-4 border-b border-divider py-3">
                <strong className="text-[14px] font-semibold">{t(`priorityName.${pr}`)}</strong>
                {KINDS.map((k) => (
                  <label key={k} className="flex flex-col gap-0.5">
                    <span className="text-[12px] text-slate">{t(`milestones.${k}`)}</span>
                    <input
                      aria-label={`${t(`priorityName.${pr}`)} ${t(`milestones.${k}`)}`}
                      value={current[pr]![k] ?? ''}
                      onChange={(e) => edit(pr, k, e.target.value)}
                      className={cn('h-[30px] w-24 rounded-[8px] bg-transparent px-2 text-[14px] font-medium tabular-nums shadow-[inset_0_0_0_1px_var(--k-ring-control)] outline-none focus:shadow-[inset_0_0_0_1.5px_var(--k-jade)]', current[pr]![k] && !parseDuration(current[pr]![k]!) && 'shadow-[inset_0_0_0_1.5px_var(--k-status-critical)]')}
                    />
                  </label>
                ))}
                <span className="flex flex-col gap-0.5"><span className="text-[12px] text-slate">{t('calendar')}</span><span className="text-[14px]">{cal?.name ?? '—'}</span></span>
              </div>
            ))}
          </div>
          <div className="flex items-center gap-3 pt-1">
            <button type="button" onClick={() => toggle.mutate(policy)} className="h-[30px] rounded-[8px] border border-ring-control px-2.5 text-[13px] font-medium">{policy.isActive ? t('disable') : t('enable')}</button>
          </div>
        </section>
      )}
      <section className="flex flex-col gap-2">
        <button type="button" onClick={() => setAdding((v) => !v)} className="inline-flex h-[30px] w-fit items-center rounded-[8px] border border-dashed border-ring-control px-2.5 text-[13.5px] text-slate-strong">{t('newPolicy')}</button>
        {adding && (
          <div className="flex flex-col gap-2 rounded-[12px] p-4 shadow-[inset_0_0_0_1px_var(--k-ring)]">
            <Field label={t('policyName')}>{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
            <div className="grid grid-cols-2 gap-2">
              <Field label={t('firstResponseMinutes')}>{(id) => <Input id={id} inputMode="numeric" value={first} onChange={(e) => setFirst(e.target.value)} />}</Field>
              <Field label={t('resolutionMinutes')}>{(id) => <Input id={id} inputMode="numeric" value={resolution} onChange={(e) => setResolution(e.target.value)} />}</Field>
            </div>
            <div><Button variant="primary" disabled={!name.trim() || !toMinutes(first) || !toMinutes(resolution)} onClick={() => create.mutate(undefined)}>{t('addPolicy')}</Button></div>
          </div>
        )}
      </section>
    </div>
  );
}

const toMin = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); return (h ?? 0) * 60 + (m ?? 0); };
const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;

function MonthGrid({ year, month, holidays }: { year: number; month: number; holidays: Map<string, string> }) {
  const t = useTranslations('service.admin');
  const { weekStartsOn } = usePreferences();
  const first = new Date(year, month, 1);
  const lead = (first.getDay() - weekStartsOn + 7) % 7;
  const order = Array.from({ length: 7 }, (_, i) => DAYS[(weekStartsOn + 6 + i) % 7]!);
  const count = new Date(year, month + 1, 0).getDate();
  const cells = [...Array.from({ length: lead }, () => null), ...Array.from({ length: count }, (_, i) => i + 1)];
  return (
    <div className="flex flex-col gap-1.5">
      <strong className="text-[14px] font-semibold">{first.toLocaleString(undefined, { month: 'long', year: 'numeric' })}</strong>
      <div className="grid grid-cols-7 gap-px text-[11px] text-slate">{order.map((d) => <span key={d} className="px-1 uppercase tracking-[0.06em]">{t(`days.${d}`)}</span>)}</div>
      <div className="grid grid-cols-7 gap-px">
        {cells.map((d, i) => {
          const key = d ? `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}` : '';
          const h = d ? holidays.get(key) : undefined;
          const weekend = ['sat', 'sun'].includes(order[i % 7]!);
          return (
            <span key={i} title={h} className={cn('flex min-h-9 flex-col rounded-[4px] px-1 py-0.5 text-[12px] tabular-nums', h ? 'bg-status-critical-tint text-status-critical-text' : weekend ? 'bg-surface-sunken text-slate' : '')}>
              {d}{h && <span className="truncate text-[10px] leading-tight">{h}</span>}
            </span>
          );
        })}
      </div>
    </div>
  );
}

function HoursTab() {
  const t = useTranslations('service.admin');
  const f = useFormat();
  const calendars = useServiceQuery<Calendar[]>('/business-hours/calendars');
  const sets = useServiceQuery<HolidaySet[]>('/business-hours/holiday-sets');
  const [sel, setSel] = useState<string | null>(null);
  const [draft, setDraft] = useState<Record<string, [string, string][]> | null>(null);
  const cal = calendars.data?.find((c) => c.id === sel) ?? calendars.data?.[0];
  const weekly = draft ?? cal?.weekly ?? {};
  const hours = Object.values(weekly).reduce((n, rs) => n + rs.reduce((a, [s, e]) => a + (toMin(e) - toMin(s)) / 60, 0), 0);
  const setId = cal?.holidaySetId ?? sets.data?.[0]?.id ?? null;
  const year = new Date().getFullYear();
  const h1 = useServiceQuery<Holiday[]>(setId ? `/business-hours/holiday-sets/${setId}/holidays?year=${year}` : null);
  const h2 = useServiceQuery<Holiday[]>(setId ? `/business-hours/holiday-sets/${setId}/holidays?year=${year + 1}` : null);
  const all = [...(h1.data ?? []), ...(h2.data ?? [])].sort((a, b) => a.date.localeCompare(b.date));
  const map = useMemo(() => new Map(all.map((h) => [h.date, h.name])), [all]);
  const [name, setName] = useState('');
  const [date, setDate] = useState('');
  const save = useServiceAction(() => api.patch(`/business-hours/calendars/${cal!.id}`, { weekly }), { onDone: () => setDraft(null) });
  const add = useServiceAction(() => api.post(`/business-hours/holiday-sets/${setId}/holidays`, { name, date }), { onDone: () => { setName(''); setDate(''); } });
  const remove = useServiceAction((id: string) => api.delete(`/business-hours/holiday-sets/${setId}/holidays/${id}`));
  const importNg = useServiceAction((y: number) => api.post(`/business-hours/holiday-sets/${setId}/generate-nigeria`, { year: y }));
  const setDay = (d: string, range: [string, string] | null) => setDraft({ ...weekly, [d]: range ? [range] : [] });
  const today = new Date();
  return (
    <div className="flex flex-col gap-6 pt-4">
      {cal && (
        <section className="flex flex-col gap-2">
          <div className="flex flex-wrap items-start gap-3">
            <div className="flex min-w-0 flex-1 flex-col gap-1.5">
              <span className={eyebrow}>{t('hours.eyebrow')}</span>
              <h2 className="m-0 text-[length:var(--k-type-title-size)] font-semibold leading-[1.15] tracking-[-0.025em]">{cal.name}</h2>
              <p className="m-0 text-[14px] text-slate-strong">{cal.timeZone}{cal.isDefault ? ` · ${t('default')}` : ''}</p>
            </div>
            <SaveBar dirty={draft !== null} saving={save.isPending} onDiscard={() => setDraft(null)} onSave={() => save.mutate(undefined)} label={t('hours.save')} />
          </div>
          {(calendars.data?.length ?? 0) > 1 && (
            <div role="tablist" aria-label={t('hours.calendars')} className="flex gap-4 border-b border-divider">
              {calendars.data!.map((c) => <button key={c.id} role="tab" aria-selected={c.id === cal.id} type="button" onClick={() => { setSel(c.id); setDraft(null); }} className={cn('h-9 text-[14px]', c.id === cal.id ? 'font-semibold shadow-[inset_0_-2px_0_var(--k-jade)]' : 'font-medium text-slate-strong')}>{c.name}</button>)}
            </div>
          )}
          <h3 className="mb-0 mt-3 text-[16px] font-semibold tracking-[-0.01em]">{t('hours.weekly')}</h3>
          <div className="flex flex-col">
            <div className="grid grid-cols-[110px_minmax(0,1fr)_220px] items-center gap-3 pb-1 font-mono text-[11px] text-slate"><span /><span className="flex justify-between">{['00', '06', '12', '18', '24'].map((h) => <span key={h}>{h}</span>)}</span><span /></div>
            {DAYS.map((d) => {
              const r = (weekly[d] ?? [])[0];
              return (
                <div key={d} className="grid h-11 grid-cols-[110px_minmax(0,1fr)_220px] items-center gap-3 border-b border-divider">
                  <span className="text-[14px] font-medium">{t(`days.${d}`)}</span>
                  <span className="relative block h-2 rounded-[4px] bg-divider">
                    {(weekly[d] ?? []).map(([s, e], i) => <span key={i} style={{ left: `${(toMin(s) / 1440) * 100}%`, width: `${((toMin(e) - toMin(s)) / 1440) * 100}%` }} className="absolute inset-y-0 rounded-[4px] bg-jade" />)}
                  </span>
                  {r ? (
                    <span className="flex items-center gap-1.5 text-[13px]">
                      <input type="time" aria-label={`${t(`days.${d}`)} ${t('hours.opens')}`} value={r[0]} onChange={(e) => setDay(d, [e.target.value, r[1]])} className="h-[28px] rounded-[7px] bg-transparent px-1.5 tabular-nums shadow-[inset_0_0_0_1px_var(--k-ring-control)]" />–
                      <input type="time" aria-label={`${t(`days.${d}`)} ${t('hours.closes')}`} value={r[1]} onChange={(e) => setDay(d, [r[0], e.target.value])} className="h-[28px] rounded-[7px] bg-transparent px-1.5 tabular-nums shadow-[inset_0_0_0_1px_var(--k-ring-control)]" />
                      <button type="button" aria-label={t('hours.closeDay', { day: t(`days.${d}`) })} onClick={() => setDay(d, null)} className="text-slate-strong">✕</button>
                    </span>
                  ) : (
                    <button type="button" onClick={() => setDay(d, ['08:00', '17:00'])} className="w-fit text-left text-[13px] text-slate-strong">{t('closed')} · {t('hours.open')}</button>
                  )}
                </div>
              );
            })}
          </div>
          <p className="m-0 text-[12.5px] text-slate">{t('hours.summary', { hours: Math.round(hours * 10) / 10, zone: cal.timeZone })}</p>
        </section>
      )}
      {cal && <HoursPreviewCard calendarId={cal.id} holidays={map} />}
      <section className="flex flex-col gap-3">
        <h3 className="m-0 text-[16px] font-semibold tracking-[-0.01em]">{t('hours.holidaysTitle')}</h3>
        <div className="grid grid-cols-2 gap-6">
          <MonthGrid year={today.getFullYear()} month={today.getMonth()} holidays={map} />
          <MonthGrid year={today.getMonth() === 11 ? today.getFullYear() + 1 : today.getFullYear()} month={(today.getMonth() + 1) % 12} holidays={map} />
        </div>
        <span className={eyebrow}>{t('hours.upcoming')}</span>
        <ul className="m-0 flex list-none flex-col p-0">
          {all.filter((h) => h.date >= today.toISOString().slice(0, 10)).map((h) => (
            <li key={h.id} className="flex h-10 items-center gap-3 border-b border-divider text-[14px]"><time className="w-32 tabular-nums text-slate-strong">{h.date}</time><span className="font-medium">{h.name}</span><button type="button" onClick={() => remove.mutate(h.id)} className="ml-auto h-[26px] rounded-[7px] px-2 text-[12.5px] text-slate-strong hover:bg-surface-sunken">{t('remove')}</button></li>
          ))}
        </ul>
        <p className="m-0 text-[12.5px] text-slate">{t('movableHint')}</p>
        <div className="flex flex-wrap gap-2">
          <Input aria-label={t('holidayName')} placeholder={t('holidayName')} value={name} onChange={(e) => setName(e.target.value)} />
          <label className="w-44"><span className="sr-only">{t('holidayDate')}</span><DatePicker value={date || null} onValueChange={(d) => setDate(d ?? '')} locale={f.locale} weekStartsOn={f.weekStartsOn} placeholder={t('holidayDate')} /></label>
          <Button disabled={!name.trim() || !date || !setId} onClick={() => add.mutate(undefined)}>{t('addHoliday')}</Button>
          <Button variant="ghost" disabled={!setId || importNg.isPending} onClick={() => importNg.mutate(year + 1)}>{t('hours.importNg', { year: year + 1 })}</Button>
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
