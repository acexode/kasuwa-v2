'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import type { SequenceStep } from '@kasuwa/shared';
import { SEQUENCE_STEP_KINDS } from '@kasuwa/shared/marketing-light';
import { Banner, Button, Checkbox, DropdownMenu, Field, Input, MoreIcon, PauseIcon, PlusIcon, Select, Sheet, Skeleton, Textarea, cn } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { useFormat } from '@/lib/preferences';
import { MarketingNav } from '@/features/marketing/marketing-nav';
import { useMk, useMkAction, useRecords } from '@/features/marketing/hooks';
import { TestSendButton } from '@/features/marketing/test-send-button';
import { timeZones } from '@/features/settings/general/general-page';
import { KIND_ICON, SwitchRow, fieldBox, fieldLabel, tzShort } from '@/features/marketing/mkt-b-ui';
import { Crumbs, Pill, RelayPage, RelayTabs, relBtn, relPrimary, type PillTone } from '@/features/relay/relay-ui';
import { SequenceEnrolments, SequenceStatsTab } from './sequence-enrolments';

type Settings = {
  throttlePerMinute?: number; dailyLimitPerMailbox?: number; stopOnReply?: boolean; stopOnMeeting?: boolean; stopOnDealClosed?: boolean;
  quietHours?: { start: string; end: string; timeZone: string };
  sendWindow?: { start: string; end: string; timeZone: string; weekdaysOnly: boolean; days?: number[] };
};
type Step = SequenceStep & { name?: string };
type Detail = {
  sequence: { id: string; name: string; status: string; owner: string; settings: Settings; steps: Step[] };
  totals: { enrolled: number; active: number; replied: number; replyRate: number | null };
  steps: { index: number; day: number; sent: number; opened: number; read: number; replied: number; created: number; done: number; due: number }[];
  people: { enrolmentId: string; personId: string; name: string; company: string | null; status: string; stepIndex: number; stopReason: string | null; days: number; openTask: string | null; lastChannel: string | null; opened: boolean; read: boolean }[];
};
type Person = { id: string; name?: { firstName?: string; lastName?: string }; emails?: { primaryEmail?: string } };
type Account = { id: string; handle: string };

const TONE: Record<string, PillTone> = { active: 'jade', paused: 'champagne', draft: 'neutral', archived: 'neutral' };
const pct = (n: number, d: number) => (d ? Math.round((n / d) * 100) : 0);
const isTask = (k: string) => k === 'call_task' || k === 'manual_task';
const DEFAULT_WINDOW = { start: '08:00', end: '18:00', timeZone: 'Africa/Lagos', weekdaysOnly: true, days: [1, 2, 3, 4, 5] };
const WEEK = [1, 2, 3, 4, 5, 6, 0] as const;
const WEEKDAYS = [1, 2, 3, 4, 5];

/** The days a window is open on; windows saved before days existed meant Mon-Fri or every day. */
export const windowDays = (w: { weekdaysOnly: boolean; days?: number[] }): number[] => w.days?.length ? w.days : w.weekdaysOnly ? WEEKDAYS : [0, 1, 2, 3, 4, 5, 6];

export function SendWindowEditor({ win, defaultZone, onChange }: { win: NonNullable<Settings['sendWindow']>; defaultZone?: string; onChange: (w: NonNullable<Settings['sendWindow']>) => void }) {
  const t = useTranslations('mktB.seqPage.rules');
  const days = windowDays(win);
  const zones = timeZones();
  const options = (zones.includes(win.timeZone) ? zones : [win.timeZone, ...zones]).map((z) => ({ value: z, label: z }));
  const commit = (patch: Partial<NonNullable<Settings['sendWindow']>>) => onChange({ ...win, ...patch, days: patch.days ?? days, weekdaysOnly: (patch.days ?? days).join() === WEEKDAYS.join() });
  const toggle = (d: number) => { const next = days.includes(d) ? days.filter((x) => x !== d) : [...days, d].sort(); if (next.length) commit({ days: next }); };
  return (
    <div className="flex flex-col gap-3 rounded-[10px] bg-seg-track p-3" data-testid="send-window-editor">
      <div className="flex flex-col gap-1"><span className={fieldLabel}>{t('windowDays')}</span>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label={t('windowDays')}>
          {WEEK.map((d) => <button key={d} type="button" aria-pressed={days.includes(d)} onClick={() => toggle(d)} className={cn('h-8 min-w-9 rounded-full border-0 px-2.5 text-[13px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-focus', days.includes(d) ? 'bg-ink text-surface' : 'bg-surface text-slate-strong shadow-[inset_0_0_0_1px_var(--k-ring-control)]')}>{t(`day.${d}`)}</button>)}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <label className="flex flex-col gap-1"><span className={fieldLabel}>{t('windowFrom')}</span><input type="time" className={fieldBox} value={win.start} onChange={(e) => e.target.value && commit({ start: e.target.value })} /></label>
        <label className="flex flex-col gap-1"><span className={fieldLabel}>{t('windowTo')}</span><input type="time" className={fieldBox} value={win.end} onChange={(e) => e.target.value && commit({ end: e.target.value })} /></label>
      </div>
      <Field label={t('windowZone')} hint={defaultZone && defaultZone !== win.timeZone ? t('windowZoneHint', { zone: defaultZone }) : undefined}>{(id) => <Select id={id} value={win.timeZone} onValueChange={(timeZone) => commit({ timeZone })} options={options} />}</Field>
    </div>
  );
}
const DEFAULT_QUIET = { start: '21:00', end: '07:00', timeZone: 'Africa/Lagos' };

/** What the card shows as its heading: the subject of an email, the title of a task, else the step's name. */
export const stepTitle = (s: Step, fallback: string): string => (s.kind === 'email' ? s.subject : isTask(s.kind) ? s.title : s.name ?? s.template?.name) || fallback;

function StepSheet({ step, onClose, onSave }: { step: Step | null; onClose: () => void; onSave: (s: Step) => void }) {
  const t = useTranslations('mktB.seqPage.step');
  const k = useTranslations('mktB.seq.kind');
  const [s, setS] = useState<Step | null>(step);
  useEffect(() => setS(step), [step]);
  if (!s) return null;
  const set = (patch: Partial<Step>) => setS({ ...s, ...patch });
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()} title={t('title')} subtitle={t('subtitle')}
      footer={<div className="flex justify-end gap-2 px-6 py-4"><Button variant="ghost" onClick={onClose}>{t('cancel')}</Button><Button variant="primary" onClick={() => onSave(s)}>{t('save')}</Button></div>}>
      <div className="flex flex-col gap-4 p-6">
        <Field label={t('kind')}>{(id) => <Select id={id} value={s.kind} onValueChange={(kind) => set({ kind: kind as SequenceStep['kind'] })} options={SEQUENCE_STEP_KINDS.map((x) => ({ value: x, label: k(x) }))} />}</Field>
        <Field label={t('wait')} hint={t('waitHint')}>{(id) => <Input id={id} type="number" min={0} max={365} value={s.delayDays} onChange={(e) => set({ delayDays: Number(e.target.value) })} />}</Field>
        {s.kind === 'email' && <Field label={t('subject')}>{(id) => <Input id={id} value={s.subject ?? ''} onChange={(e) => set({ subject: e.target.value })} />}</Field>}
        {(s.kind === 'whatsapp' || s.kind === 'sms') && <Field label={t('name')}>{(id) => <Input id={id} value={s.name ?? ''} onChange={(e) => set({ name: e.target.value })} />}</Field>}
        {isTask(s.kind) && <Field label={t('taskTitle')}>{(id) => <Input id={id} value={s.title ?? ''} onChange={(e) => set({ title: e.target.value })} />}</Field>}
        <Field label={isTask(s.kind) ? t('taskNote') : t('message')} hint={isTask(s.kind) ? undefined : t('mergeHint')}>{(id) => <Textarea id={id} rows={6} value={s.body ?? ''} onChange={(e) => set({ body: e.target.value })} />}</Field>
        {s.kind === 'whatsapp' && <Field label={t('template')} hint={t('templateHint')}>{(id) => <Input id={id} value={s.template?.name ?? ''} onChange={(e) => set({ template: e.target.value ? { name: e.target.value, language: s.template?.language ?? 'en', params: s.template?.params } : undefined })} />}</Field>}
        {(s.kind === 'whatsapp' || s.kind === 'sms') && <TestSendButton payload={s.kind === 'whatsapp' && s.template?.name ? { channel: 'whatsapp', template: { name: s.template.name, language: s.template.language ?? 'en', params: s.template.params ?? [] } } : (s.body ?? '').trim() ? { channel: s.kind, text: s.body ?? '' } : null} />}
      </div>
    </Sheet>
  );
}

function EnrolSheet({ seq, onClose }: { seq: Detail['sequence']; onClose: () => void }) {
  const t = useTranslations('mktB.seqPage.enrol');
  const people = useRecords<Person>('person', 100);
  const accounts = useMk<Account[]>('/connected-accounts');
  const [picked, setPicked] = useState<string[]>([]);
  const [account, setAccount] = useState<string | undefined>();
  const [search, setSearch] = useState('');
  const needsMailbox = seq.steps.some((s) => s.kind === 'email');
  const enrol = useMkAction(() => api.post<{ data: { result: string }[] }>(`/sequences/${seq.id}/enrol`, { personIds: picked, accountId: account }), { success: t('done'), onDone: onClose });
  const label = (p: Person) => `${p.name?.firstName ?? ''} ${p.name?.lastName ?? ''}`.trim() || p.emails?.primaryEmail || p.id;
  const shown = (people.data ?? []).filter((p) => !search || `${label(p)} ${p.emails?.primaryEmail ?? ''}`.toLowerCase().includes(search.toLowerCase()));
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()} title={t('title')} subtitle={t('subtitle')}
      footer={<div className="flex items-center justify-end gap-2 px-6 py-4"><Button variant="ghost" onClick={onClose}>{t('cancel')}</Button><Button variant="primary" disabled={!picked.length || (needsMailbox && !account) || seq.status !== 'active' || enrol.isPending} onClick={() => enrol.mutate(undefined)}>{t('submit', { count: picked.length })}</Button></div>}>
      <div className="flex flex-col gap-4 p-6">
        {seq.status !== 'active' && <Banner tone="warning" title={t('inactive')}>{t('inactiveBody')}</Banner>}
        {needsMailbox && <Field label={t('mailbox')}>{(id) => <Select id={id} value={account} placeholder={t('pickMailbox')} onValueChange={setAccount} options={(accounts.data ?? []).map((a) => ({ value: a.id, label: a.handle }))} />}</Field>}
        <Field label={t('search')}>{(id) => <Input id={id} value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('search')} />}</Field>
        <ul className="m-0 flex list-none flex-col gap-1 p-0">
          {shown.map((p) => <li key={p.id}><Checkbox checked={picked.includes(p.id)} onCheckedChange={(c) => setPicked(c ? [...picked, p.id] : picked.filter((x) => x !== p.id))} label={`${label(p)}${p.emails?.primaryEmail ? ` <${p.emails.primaryEmail}>` : ''}`} /></li>)}
        </ul>
      </div>
    </Sheet>
  );
}

export function SequencePage({ id }: { id: string }) {
  const t = useTranslations('mktB.seqPage');
  const k = useTranslations('mktB.seq.kind');
  const s = useTranslations('mktB.seq');
  const tw = useTranslations('w24cSequences.tabs');
  const f = useFormat();
  const tenant = getTenant();
  const q = useMk<Detail>(`/marketing/sequences/${id}/detail`);
  const [name, setName] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ index: number; step: Step } | null>(null);
  const [enrolling, setEnrolling] = useState(false);
  const [tab, setTab] = useState<'steps' | 'enrolments' | 'stats'>('steps');
  const d = q.data;
  const seq = d?.sequence;
  const settings: Settings = seq?.settings ?? {};
  const [limits, setLimits] = useState<{ daily: string; rate: string } | null>(null);
  useEffect(() => { if (seq) setLimits({ daily: String(settings.dailyLimitPerMailbox ?? 100), rate: String(settings.throttlePerMinute ?? 30) }); }, [seq?.id, settings.dailyLimitPerMailbox, settings.throttlePerMinute]);

  const workspace = useMk<{ defaultTimeZone: string }>('/workspace');
  const patch = useMkAction((body: Record<string, unknown>) => api.patch(`/records/sequence/${id}`, body));
  const saveSteps = (steps: Step[]) => patch.mutate({ steps });
  const saveSettings = (next: Settings) => patch.mutate({ settings: next });
  const pause = useMkAction(() => api.post(`/sequences/${id}/pause`), { success: t('paused') });
  const activate = useMkAction(() => api.post(`/sequences/${id}/activate`), { success: t('activated') });

  if (q.isLoading || !d || !seq) return <RelayPage><MarketingNav current="sequences" /><Skeleton className="h-64" /></RelayPage>;
  const span = d.steps.at(-1)?.day ?? 0;
  const sub = [seq.owner, t('sub.steps', { count: seq.steps.length, days: span }), t('sub.people', { count: d.totals.enrolled }), d.totals.replyRate != null ? t('sub.replied', { pct: d.totals.replyRate }) : null].filter(Boolean).join(' · ');
  const win = settings.sendWindow;
  const workspaceZone = workspace.data?.defaultTimeZone;
  const quiet = settings.quietHours;
  const move = (i: number, dir: -1 | 1) => { const j = i + dir; if (j < 0 || j >= seq.steps.length) return; const n = [...seq.steps]; [n[i], n[j]] = [n[j]!, n[i]!]; saveSteps(n); };
  const channelName = (c: string | null) => (c ? k(c) : '');

  return (
    <RelayPage>
      <MarketingNav current="sequences" />
      <div className="flex flex-wrap items-start gap-4">
        <div className="flex min-w-0 flex-[1_1_360px] flex-col gap-1.5">
          <Crumbs items={[{ label: s('crumb.marketing'), href: `/${tenant}/marketing/sequences` }, { label: s('crumb.sequences'), href: `/${tenant}/marketing/sequences` }, seq.name]} />
          <div className="flex flex-wrap items-center gap-3">
            <input aria-label={s('name')} value={name ?? seq.name} onChange={(e) => setName(e.target.value)} onBlur={() => { if (name !== null && name.trim() && name !== seq.name) patch.mutate({ name: name.trim() }); setName(null); }}
              className="m-0 min-w-[8ch] max-w-full flex-[0_1_auto] bg-transparent [field-sizing:content] text-2xl leading-[1.25] font-semibold tracking-[-0.02em] outline-none focus-visible:ring-2 focus-visible:ring-focus" />
            <Pill tone={TONE[seq.status] ?? 'neutral'}>{s(`status.${seq.status}`)}</Pill>
          </div>
          <span className="text-md text-slate tabular-nums">{sub}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {seq.status === 'active' ? <button type="button" className={relBtn} onClick={() => pause.mutate(undefined)}><PauseIcon size={16} aria-hidden />{t('pause')}</button> : <button type="button" className={relBtn} onClick={() => activate.mutate(undefined)}>{seq.status === 'paused' ? t('resume') : t('activate')}</button>}
          <button type="button" className={relPrimary} onClick={() => setEnrolling(true)}><PlusIcon size={16} aria-hidden />{t('enrol.button')}</button>
        </div>
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)_380px] items-start gap-5 max-lg:grid-cols-1">
        <div className="flex min-w-0 flex-col gap-4">
          <RelayTabs label={tw('label')} value={tab} onChange={(k) => setTab(k as 'steps' | 'enrolments' | 'stats')} tabs={[{ key: 'steps', label: tw('steps'), count: seq.steps.length }, { key: 'enrolments', label: tw('enrolments'), count: d.totals.enrolled }, { key: 'stats', label: tw('stats') }]} />
          {tab === 'enrolments' && <SequenceEnrolments sequenceId={id} stepCount={seq.steps.length} />}
          {tab === 'stats' && <SequenceStatsTab sequenceId={id} />}
          {tab === 'steps' && <div className="flex min-w-0 flex-col">
          {seq.steps.map((st, i) => {
            const x = d.steps[i]!;
            const Icon = KIND_ICON[st.kind]!;
            const task = isTask(st.kind);
            const reached = task ? x.created > 0 : x.sent > 0;
            return (
              <div key={i} className="relative flex gap-4 pb-4">
                <span aria-hidden className="absolute top-12 bottom-0 left-[31px] w-px bg-ring-control" />
                <span className="flex w-16 flex-none flex-col items-center gap-1">
                  <span className="text-[12px] font-semibold text-slate">{t('day', { n: x.day })}</span>
                  <span className="flex size-8 items-center justify-center rounded-full bg-surface text-slate-strong shadow-[inset_0_0_0_1px_var(--k-ring-control)]"><Icon size={16} aria-hidden /></span>
                </span>
                <div className="flex min-w-0 flex-1 flex-col gap-2 rounded-[12px] bg-surface p-4 shadow-[0_0_0_1px_var(--k-ring)]">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex h-6 flex-none items-center rounded-[3px] bg-divider px-2 text-[12px] font-medium whitespace-nowrap text-slate-strong">{k(st.kind)}</span>
                    <span className="min-w-0 flex-1 truncate text-[14px] font-semibold">{stepTitle(st, t('untitledStep'))}</span>
                    <DropdownMenu
                      trigger={<button type="button" aria-label={t('stepActions')} title={t('stepActions')} className="flex size-7 flex-none items-center justify-center rounded-[10px] border-0 bg-transparent text-slate-strong outline-none hover:bg-seg-track focus-visible:ring-2 focus-visible:ring-focus"><MoreIcon size={16} aria-hidden /></button>}
                      items={[
                        { label: t('edit'), onSelect: () => setEditing({ index: i, step: st }) },
                        ...(i > 0 ? [{ label: t('moveUp'), onSelect: () => move(i, -1) }] : []),
                        ...(i < seq.steps.length - 1 ? [{ label: t('moveDown'), onSelect: () => move(i, 1) }] : []),
                        { label: t('remove'), onSelect: () => saveSteps(seq.steps.filter((_, j) => j !== i)) },
                      ]}
                    />
                  </div>
                  {st.body && <span className="line-clamp-3 text-[14px] leading-normal text-slate-strong">{st.body}</span>}
                  <span className="flex flex-wrap gap-4 text-[12px] text-slate tabular-nums">
                    {!reached ? <span>{t('notReached')}</span> : task ? (
                      <><span>{t('created', { n: f.number(x.created) })}</span><span>{t('done', { n: f.number(x.done) })}</span>{x.due > 0 && <span>{t('dueToday', { n: f.number(x.due) })}</span>}</>
                    ) : (
                      <><span>{t('sent', { n: f.number(x.sent) })}</span>{st.kind === 'email' && <span>{t('opened', { pct: pct(x.opened, x.sent) })}</span>}{st.kind === 'whatsapp' && <span>{t('read', { pct: pct(x.read, x.sent) })}</span>}<span>{t('replied', { pct: pct(x.replied, x.sent) })}</span></>
                    )}
                  </span>
                </div>
              </div>
            );
          })}
          <div className="pl-20"><button type="button" className={relBtn} onClick={() => { const index = seq.steps.length; setEditing({ index, step: { kind: 'email', delayDays: index ? 2 : 0 } as Step }); }}><PlusIcon size={16} aria-hidden />{t('addStep')}</button></div>
          </div>}
        </div>
        <div className="flex flex-col gap-5">
          <section className="flex min-w-0 flex-col gap-3 rounded-card bg-surface p-5 shadow-[0_0_0_1px_var(--k-ring)]">
            <h2 className="m-0 text-lg font-semibold">{t('rules.title')}</h2>
            <div className="flex flex-col gap-3">
              <SwitchRow on={!!win} label={t('rules.weekdaysShort')} onChange={(on) => saveSettings({ ...settings, sendWindow: on ? { ...DEFAULT_WINDOW, timeZone: workspaceZone ?? DEFAULT_WINDOW.timeZone } : undefined })}>{win ? t('rules.window', { days: windowDays(win).map((x) => t(`rules.day.${x}`)).join(', '), from: win.start, to: win.end, tz: tzShort(win.timeZone) }) : t('rules.weekdaysOff')}</SwitchRow>
              {win && <SendWindowEditor win={win} defaultZone={workspaceZone} onChange={(w) => saveSettings({ ...settings, sendWindow: w })} />}
              <SwitchRow on={!!quiet} label={t('rules.quietShort')} onChange={(on) => saveSettings({ ...settings, quietHours: on ? DEFAULT_QUIET : undefined })}>{quiet ? t('rules.quiet', { from: quiet.start, to: quiet.end }) : t('rules.quietOff')}</SwitchRow>
              <SwitchRow on={settings.stopOnReply !== false} label={t('rules.reply')} onChange={(on) => saveSettings({ ...settings, stopOnReply: on })}>{t('rules.reply')}</SwitchRow>
              <SwitchRow on={!!settings.stopOnMeeting} label={t('rules.meeting')} onChange={(on) => saveSettings({ ...settings, stopOnMeeting: on })}>{t('rules.meeting')}</SwitchRow>
              <SwitchRow on={!!settings.stopOnDealClosed} label={t('rules.deal')} onChange={(on) => saveSettings({ ...settings, stopOnDealClosed: on })}>{t('rules.deal')}</SwitchRow>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <label className="flex flex-col gap-1"><span className={fieldLabel}>{t('rules.daily')}</span>
                <input type="number" min={1} className={fieldBox} value={limits?.daily ?? ''} onChange={(e) => setLimits({ daily: e.target.value, rate: limits?.rate ?? '' })} onBlur={() => { const n = Number(limits?.daily); if (n >= 1 && n !== settings.dailyLimitPerMailbox) saveSettings({ ...settings, dailyLimitPerMailbox: n }); }} /></label>
              <label className="flex flex-col gap-1"><span className={fieldLabel}>{t('rules.perMinute')}</span>
                <input type="number" min={1} className={fieldBox} value={limits?.rate ?? ''} onChange={(e) => setLimits({ daily: limits?.daily ?? '', rate: e.target.value })} onBlur={() => { const n = Number(limits?.rate); if (n >= 1 && n !== settings.throttlePerMinute) saveSettings({ ...settings, throttlePerMinute: n }); }} /></label>
            </div>
          </section>
          <section className="flex min-w-0 flex-col gap-3 rounded-card bg-surface p-5 shadow-[0_0_0_1px_var(--k-ring)]">
            <div className="flex items-baseline justify-between gap-3"><h2 className="m-0 text-lg font-semibold">{t('people.title')}</h2><span className="text-[13px] text-slate">{t('people.count', { count: d.totals.enrolled })}</span></div>
            {d.people.length === 0 && <p className="m-0 text-[13px] text-slate">{t('people.empty')}</p>}
            {d.people.map((p) => {
              const tone: PillTone = p.openTask ? 'champagne' : p.status === 'replied' ? 'jade' : 'neutral';
              const label = p.status === 'replied' ? t('people.stoppedReplied')
                : p.status === 'completed' ? t('people.completed')
                : p.status === 'stopped' ? t('people.stopped', { reason: p.stopReason ?? '' })
                : p.openTask ? t(p.openTask === 'call' ? 'people.callDue' : 'people.taskDue')
                : p.lastChannel === 'email' && p.opened ? t('people.emailOpened')
                : p.lastChannel === 'whatsapp' && p.read ? t('people.whatsappRead')
                : p.lastChannel ? t('people.sent', { channel: channelName(p.lastChannel) }) : t('people.waiting');
              return (
                <div key={p.enrolmentId} className="flex min-h-12 items-center gap-3 border-t border-divider">
                  <span aria-hidden className="inline-flex size-7 flex-none items-center justify-center rounded-full bg-divider text-[12px] font-semibold text-slate-strong">{Array.from(p.name || '?').slice(0, 1).concat(Array.from(p.name.split(' ')[1] ?? '').slice(0, 1)).join('').toUpperCase()}</span>
                  <span className="flex min-w-0 flex-1 flex-col"><span className="truncate text-[14px] font-medium">{p.name}</span><span className="truncate text-[12px] text-slate">{p.status === 'replied' ? (p.company ? t('people.repliedLine', { company: p.company }) : t('people.repliedOnly')) : p.company ? t('people.dayLine', { company: p.company, n: p.days }) : t('people.dayOnly', { n: p.days })}</span></span>
                  <Pill tone={tone}>{label}</Pill>
                </div>
              );
            })}
          </section>
        </div>
      </div>
      <StepSheet step={editing?.step ?? null} onClose={() => setEditing(null)} onSave={(st) => { if (!editing) return; const n = [...seq.steps]; if (editing.index >= n.length) n.push(st); else n[editing.index] = st; saveSteps(n); setEditing(null); }} />
      {enrolling && <EnrolSheet seq={seq} onClose={() => setEnrolling(false)} />}
    </RelayPage>
  );
}
