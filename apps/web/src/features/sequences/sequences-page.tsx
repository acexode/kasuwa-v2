'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { SequenceStep } from '@kasuwa/shared';
import { SEQUENCE_STEP_KINDS } from '@kasuwa/shared/marketing-light';
import { Button, Card, Checkbox, Field, Input, Select, Skeleton, Tag, Textarea } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { MarketingFrame } from '@/features/marketing/chrome';
import { useMk, useMkAction, useRecords } from '@/features/marketing/hooks';

type Sequence = { id: string; name: string; status: string; steps: SequenceStep[]; settings: { throttlePerMinute?: number; dailyLimitPerMailbox?: number; quietHours?: { start: string; end: string; timeZone: string } } };
type Stats = { enrolled: number; active: number; replied: number; completed: number; stopped: number };
type Person = { id: string; name?: { firstName?: string; lastName?: string }; emails?: { primaryEmail?: string } };
type Account = { id: string; handle: string };
type Task = { id: string; kind: 'call' | 'manual'; title: string; dueAt: string; personId: string | null; personName: { firstName?: string; lastName?: string } | null; sequenceName: string };

const isTask = (k: string) => k === 'call_task' || k === 'manual_task';

function StepRow({ step, index, onChange, onRemove }: { step: SequenceStep; index: number; onChange: (s: SequenceStep) => void; onRemove: () => void }) {
  const t = useTranslations('sequences');
  return (
    <div className="flex flex-col gap-2 rounded border border-border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <Tag>{index + 1}</Tag>
        <Select aria-label={t('stepKind')} value={step.kind} onValueChange={(kind) => onChange({ ...step, kind: kind as SequenceStep['kind'] })} options={SEQUENCE_STEP_KINDS.map((k) => ({ value: k, label: t(`kind.${k}`) }))} />
        <Field label={t(index === 0 ? 'startAfter' : 'waitDays')}>{(id) => <Input id={id} type="number" min={0} value={step.delayDays} onChange={(e) => onChange({ ...step, delayDays: Number(e.target.value) })} className="w-20" />}</Field>
        <Button size="sm" variant="ghost" className="ml-auto" onClick={onRemove}>{t('removeStep')}</Button>
      </div>
      {step.kind === 'email' && <Field label={t('subject')}>{(id) => <Input id={id} value={step.subject ?? ''} onChange={(e) => onChange({ ...step, subject: e.target.value })} />}</Field>}
      {(step.kind === 'email' || step.kind === 'sms' || step.kind === 'whatsapp') && <Field label={t('message')} hint={t('mergeHint')}>{(id) => <Textarea id={id} rows={3} value={step.body ?? ''} onChange={(e) => onChange({ ...step, body: e.target.value })} />}</Field>}
      {step.kind === 'whatsapp' && <Field label={t('templateName')}>{(id) => <Input id={id} value={step.template?.name ?? ''} onChange={(e) => onChange({ ...step, template: e.target.value ? { name: e.target.value, language: step.template?.language ?? 'en', params: step.template?.params } : undefined })} />}</Field>}
      {isTask(step.kind) && <Field label={t('taskTitle')}>{(id) => <Input id={id} value={step.title ?? ''} onChange={(e) => onChange({ ...step, title: e.target.value })} />}</Field>}
    </div>
  );
}

function EnrolPanel({ seq }: { seq: Sequence }) {
  const t = useTranslations('sequences');
  const people = useRecords<Person>('person', 50);
  const accounts = useMk<Account[]>('/connected-accounts');
  const stats = useMk<Stats>(`/sequences/${seq.id}/stats`);
  const [picked, setPicked] = useState<string[]>([]);
  const [account, setAccount] = useState<string | undefined>();
  const needsMailbox = seq.steps.some((s) => s.kind === 'email');
  const enrol = useMkAction(() => api.post<{ data: { result: string }[] }>(`/sequences/${seq.id}/enrol`, { personIds: picked, accountId: account }), { success: t('enrolled'), onDone: () => setPicked([]) });
  return (
    <div className="flex flex-col gap-2">
      {stats.data && <dl className="grid grid-cols-5 gap-2 text-center text-sm">{(['enrolled', 'active', 'replied', 'completed', 'stopped'] as const).map((k) => <div key={k} className="rounded border border-border p-2"><dt className="text-xs text-fg-muted">{t(`stats.${k}`)}</dt><dd className="font-semibold">{stats.data![k]}</dd></div>)}</dl>}
      {needsMailbox && <Field label={t('mailbox')}>{(id) => <Select id={id} value={account} placeholder={t('pickMailbox')} onValueChange={setAccount} options={(accounts.data ?? []).map((a) => ({ value: a.id, label: a.handle }))} />}</Field>}
      <ul className="grid max-h-48 gap-1 overflow-auto sm:grid-cols-2">
        {people.data?.map((p) => (
          <li key={p.id}><Checkbox checked={picked.includes(p.id)} onCheckedChange={(c) => setPicked(c ? [...picked, p.id] : picked.filter((x) => x !== p.id))} label={`${p.name?.firstName ?? ''} ${p.name?.lastName ?? ''} ${p.emails?.primaryEmail ? `<${p.emails.primaryEmail}>` : ''}`} /></li>
        ))}
      </ul>
      <div><Button variant="primary" disabled={!picked.length || (needsMailbox && !account) || seq.status !== 'active'} onClick={() => enrol.mutate(undefined)}>{t('enrol', { count: picked.length })}</Button>{seq.status !== 'active' && <span className="ml-2 text-sm text-fg-muted">{t('activateFirst')}</span>}</div>
    </div>
  );
}

export function SequencesPage() {
  const t = useTranslations('sequences');
  const { tenant } = useParams<{ tenant: string }>();
  const list = useRecords<Sequence>('sequence');
  const [editing, setEditing] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [steps, setSteps] = useState<SequenceStep[]>([]);
  const [throttle, setThrottle] = useState(30);
  const [daily, setDaily] = useState(100);
  const [quiet, setQuiet] = useState({ on: true, start: '21:00', end: '07:00' });
  const [open, setOpen] = useState<string | null>(null);
  const settings = { throttlePerMinute: throttle, dailyLimitPerMailbox: daily, ...(quiet.on ? { quietHours: { start: quiet.start, end: quiet.end, timeZone: 'Africa/Lagos' } } : {}) };
  const reset = () => { setEditing(null); setName(''); setSteps([]); };
  const save = useMkAction(() => (editing ? api.patch(`/records/sequence/${editing}`, { name, steps, settings }) : api.post('/records/sequence', { name, steps, settings })), { success: t('saved'), onDone: reset });
  const activate = useMkAction((id: string) => api.post(`/sequences/${id}/activate`), { success: t('activated') });
  const load = (s: Sequence) => { setEditing(s.id); setName(s.name); setSteps(s.steps ?? []); setThrottle(s.settings?.throttlePerMinute ?? 30); setDaily(s.settings?.dailyLimitPerMailbox ?? 100); setQuiet({ on: !!s.settings?.quietHours, start: s.settings?.quietHours?.start ?? '21:00', end: s.settings?.quietHours?.end ?? '07:00' }); };

  return (
    <MarketingFrame title={t('title')} section="sequences">
      <p className="text-sm text-fg-muted">{t('intro')} <Link className="text-primary underline" href={`/${tenant}/marketing/sequences/tasks`}>{t('myTasks')}</Link></p>
      <Card className="flex flex-col gap-3">
        <h2 className="text-md font-semibold">{editing ? t('edit') : t('new')}</h2>
        <Field label={t('name')}>{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
        {steps.map((s, i) => <StepRow key={i} step={s} index={i} onChange={(x) => setSteps(steps.map((y, j) => (j === i ? x : y)))} onRemove={() => setSteps(steps.filter((_, j) => j !== i))} />)}
        <div><Button size="sm" onClick={() => setSteps([...steps, { kind: 'email', delayDays: steps.length ? 2 : 0 }])}>{t('addStep')}</Button></div>
        <div className="grid gap-3 sm:grid-cols-4">
          <Field label={t('throttle')}>{(id) => <Input id={id} type="number" min={1} value={throttle} onChange={(e) => setThrottle(Number(e.target.value))} />}</Field>
          <Field label={t('dailyLimit')}>{(id) => <Input id={id} type="number" min={1} value={daily} onChange={(e) => setDaily(Number(e.target.value))} />}</Field>
          <Field label={t('quietFrom')}>{(id) => <Input id={id} type="time" value={quiet.start} disabled={!quiet.on} onChange={(e) => setQuiet({ ...quiet, start: e.target.value })} />}</Field>
          <Field label={t('quietTo')}>{(id) => <Input id={id} type="time" value={quiet.end} disabled={!quiet.on} onChange={(e) => setQuiet({ ...quiet, end: e.target.value })} />}</Field>
        </div>
        <Checkbox checked={quiet.on} onCheckedChange={(c) => setQuiet({ ...quiet, on: c === true })} label={t('quietHours')} />
        <div className="flex gap-2"><Button variant="primary" disabled={!name.trim()} onClick={() => save.mutate(undefined)}>{t('save')}</Button>{editing && <Button variant="ghost" onClick={reset}>{t('cancel')}</Button>}</div>
      </Card>

      {list.isLoading ? <Skeleton className="h-24" /> : list.data?.map((s) => (
        <Card key={s.id} className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <strong>{s.name}</strong>
            <Tag color={s.status === 'active' ? 'green' : 'gray'}>{t(`status.${s.status}`)}</Tag>
            <span className="text-sm text-fg-muted">{t('stepCount', { count: s.steps?.length ?? 0 })}</span>
            <span className="ml-auto flex gap-2">
              <Button size="sm" onClick={() => load(s)}>{t('edit')}</Button>
              {s.status !== 'active' && <Button size="sm" variant="primary" onClick={() => activate.mutate(s.id)}>{t('activate')}</Button>}
              <Button size="sm" variant="ghost" onClick={() => setOpen(open === s.id ? null : s.id)}>{t('enrolToggle')}</Button>
            </span>
          </div>
          {open === s.id && <EnrolPanel seq={s} />}
        </Card>
      ))}
    </MarketingFrame>
  );
}

export function MySequenceTasksPage() {
  const t = useTranslations('sequences');
  const tasks = useMk<Task[]>('/sequences/my-tasks');
  const done = useMkAction(({ id, outcome }: { id: string; outcome: 'done' | 'skipped' }) => api.post(`/sequences/tasks/${id}/complete`, { outcome }), { success: t('taskDone') });
  return (
    <MarketingFrame title={t('myTasks')} section="sequences">
      {tasks.isLoading ? <Skeleton className="h-24" /> : !tasks.data?.length ? <p className="text-fg-muted">{t('noTasks')}</p> : tasks.data.map((x) => (
        <Card key={x.id} className="flex items-center gap-3">
          <Tag color={x.kind === 'call' ? 'blue' : 'gray'}>{t(x.kind === 'call' ? 'kind.call_task' : 'kind.manual_task')}</Tag>
          <div className="flex flex-col"><strong>{x.title}</strong><span className="text-sm text-fg-muted">{[x.personName?.firstName, x.personName?.lastName].filter(Boolean).join(' ')} · {x.sequenceName} · {new Date(x.dueAt).toLocaleString()}</span></div>
          <span className="ml-auto flex gap-2"><Button size="sm" variant="primary" onClick={() => done.mutate({ id: x.id, outcome: 'done' })}>{t('markDone')}</Button><Button size="sm" variant="ghost" onClick={() => done.mutate({ id: x.id, outcome: 'skipped' })}>{t('skip')}</Button></span>
        </Card>
      ))}
    </MarketingFrame>
  );
}
