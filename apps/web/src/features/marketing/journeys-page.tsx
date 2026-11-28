'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { JourneyDefinition, JourneyStep } from '@kasuwa/shared';
import { JOURNEY_STEP_TYPES, validateJourney } from '@kasuwa/shared/marketing-light';
import { Banner, Button, Card, Field, Input, Select, Skeleton, Tag, Textarea } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { MarketingFrame } from './chrome';
import { useMk, useMkAction, useRecords } from './hooks';
import { JourneyCanvas } from './journey-canvas';

type Journey = { id: string; name: string; status: string; entry: { kind: string; segmentId?: string; formId?: string; event?: string }; definition: JourneyDefinition };
type Stats = { enrolled: number; active: number; completed: number; goalReached: number; exited: number };
type Enrolment = { id: string; personId: string; status: string; currentStep: string | null; exitReason: string | null };
const ENTRY_EVENTS = ['email_opened', 'email_clicked', 'form_submitted', 'page_visited', 'event_registered'] as const;

/** Next free `sN` id. */
export const nextStepId = (steps: JourneyStep[]): string => {
  let n = steps.length + 1;
  while (steps.some((s) => s.id === `s${n}`)) n++;
  return `s${n}`;
};

function StepEditor({ step, steps, onChange, onRemove }: { step: JourneyStep; steps: JourneyStep[]; onChange: (s: JourneyStep) => void; onRemove: () => void }) {
  const t = useTranslations('marketing');
  const set = (k: string, v: unknown) => onChange({ ...step, settings: { ...step.settings, [k]: v } });
  const str = (k: string) => String(step.settings[k] ?? '');
  const targets = [{ value: '__end', label: t('journeys.end') }, ...steps.filter((s) => s.id !== step.id).map((s) => ({ value: s.id, label: `${s.id} - ${t(`journeys.type.${s.type}`)}` }))];
  const target = (key: 'next' | 'yes' | 'no' | 'timeoutNext', label: string) => (
    <Field label={label}>{(id) => <Select id={id} value={step[key] ?? '__end'} onValueChange={(v) => onChange({ ...step, [key]: v === '__end' ? null : v })} options={targets} />}</Field>
  );
  return (
    <div className="flex flex-col gap-2 rounded border border-border p-3">
      <div className="flex items-center gap-2">
        <Tag>{step.id}</Tag>
        <Select aria-label={t('journeys.stepType')} value={step.type} onValueChange={(type) => onChange({ ...step, type: type as JourneyStep['type'], settings: {} })} options={JOURNEY_STEP_TYPES.map((x) => ({ value: x, label: t(`journeys.type.${x}`) }))} />
        <Button size="sm" variant="ghost" className="ml-auto" onClick={onRemove}>{t('journeys.removeStep')}</Button>
      </div>
      {step.type === 'send_email' && (
        <div className="grid gap-2 sm:grid-cols-2">
          <Field label={t('journeys.fromEmail')}>{(id) => <Input id={id} value={str('fromEmail')} onChange={(e) => set('fromEmail', e.target.value)} />}</Field>
          <Field label={t('journeys.subject')}>{(id) => <Input id={id} value={str('subject')} onChange={(e) => set('subject', e.target.value)} />}</Field>
          <Field className="sm:col-span-2" label={t('journeys.bodyHtml')} hint={t('journeys.mergeHint')}>{(id) => <Textarea id={id} rows={4} value={str('html')} onChange={(e) => set('html', e.target.value)} />}</Field>
        </div>
      )}
      {step.type === 'send_whatsapp' && (
        <div className="grid gap-2 sm:grid-cols-2">
          <Field label={t('journeys.templateName')}>{(id) => <Input id={id} value={String((step.settings.template as { name?: string } | undefined)?.name ?? '')} onChange={(e) => set('template', { ...(step.settings.template as object), name: e.target.value })} />}</Field>
          <Field label={t('journeys.freeText')}>{(id) => <Input id={id} value={str('text')} onChange={(e) => set('text', e.target.value)} />}</Field>
        </div>
      )}
      {step.type === 'send_sms' && <Field label={t('journeys.smsText')}>{(id) => <Textarea id={id} rows={2} value={str('text')} onChange={(e) => set('text', e.target.value)} />}</Field>}
      {step.type === 'wait' && (
        <div className="flex gap-2">
          <Field label={t('journeys.days')}>{(id) => <Input id={id} type="number" min={0} value={str('days')} onChange={(e) => set('days', Number(e.target.value))} className="w-24" />}</Field>
          <Field label={t('journeys.hours')}>{(id) => <Input id={id} type="number" min={0} value={str('hours')} onChange={(e) => set('hours', Number(e.target.value))} className="w-24" />}</Field>
        </div>
      )}
      {step.type === 'wait_until_event' && (
        <div className="flex flex-wrap gap-2">
          <Field label={t('journeys.event')}>{(id) => <Select id={id} value={str('event') || undefined} placeholder={t('journeys.pickEvent')} onValueChange={(v) => set('event', v)} options={ENTRY_EVENTS.map((e) => ({ value: e, label: t(`events.${e}`) }))} />}</Field>
          <Field label={t('journeys.timeoutHours')}>{(id) => <Input id={id} type="number" min={1} value={Math.round(Number(step.settings.timeoutMinutes ?? 0) / 60) || ''} onChange={(e) => set('timeoutMinutes', Number(e.target.value) * 60)} className="w-28" />}</Field>
          {target('timeoutNext', t('journeys.onTimeout'))}
        </div>
      )}
      {step.type === 'branch' && (
        <div className="flex flex-wrap gap-2">
          <Field label={t('journeys.condition')}>{(id) => (
            <Select id={id} value={step.condition?.kind ?? 'engagement'} onValueChange={(kind) => onChange({ ...step, condition: kind === 'engagement' ? { kind, event: 'email_opened' } : kind === 'score' ? { kind: 'score', min: 50 } : { kind: 'field', filter: {} } } as JourneyStep)}
              options={[{ value: 'engagement', label: t('journeys.condEngagement') }, { value: 'score', label: t('journeys.condScore') }, { value: 'field', label: t('journeys.condField') }]} />
          )}</Field>
          {step.condition?.kind === 'engagement' && <Field label={t('journeys.event')}>{(id) => <Select id={id} value={step.condition && 'event' in step.condition ? step.condition.event : 'email_opened'} onValueChange={(event) => onChange({ ...step, condition: { kind: 'engagement', event: event as (typeof ENTRY_EVENTS)[number] } })} options={ENTRY_EVENTS.map((e) => ({ value: e, label: t(`events.${e}`) }))} />}</Field>}
          {step.condition?.kind === 'score' && <Field label={t('journeys.minScore')}>{(id) => <Input id={id} type="number" value={step.condition && 'min' in step.condition ? step.condition.min : 0} onChange={(e) => onChange({ ...step, condition: { kind: 'score', min: Number(e.target.value) } })} className="w-24" />}</Field>}
          {step.condition?.kind === 'field' && <Field label={t('journeys.fieldFilter')} hint={t('journeys.fieldFilterHint')}>{(id) => <Input id={id} defaultValue={JSON.stringify(step.condition && 'filter' in step.condition ? step.condition.filter : {})} onBlur={(e) => { try { onChange({ ...step, condition: { kind: 'field', filter: JSON.parse(e.target.value) as Record<string, unknown> } }); } catch { /* keep the last valid filter */ } }} />}</Field>}
          {target('yes', t('journeys.ifYes'))}
          {target('no', t('journeys.ifNo'))}
        </div>
      )}
      {step.type === 'update_field' && (
        <div className="flex gap-2">
          <Field label={t('journeys.fieldName')}>{(id) => <Input id={id} value={str('field')} onChange={(e) => set('field', e.target.value)} />}</Field>
          <Field label={t('journeys.fieldValue')}>{(id) => <Input id={id} value={str('value')} onChange={(e) => set('value', e.target.value)} />}</Field>
        </div>
      )}
      {step.type === 'add_to_list' && <Field label={t('journeys.listId')}>{(id) => <Input id={id} value={str('listId')} onChange={(e) => set('listId', e.target.value)} />}</Field>}
      {step.type === 'notify_owner' && (
        <div className="flex gap-2">
          <Field label={t('journeys.notifyTitle')}>{(id) => <Input id={id} value={str('title')} onChange={(e) => set('title', e.target.value)} />}</Field>
          <Field label={t('journeys.notifyBody')}>{(id) => <Input id={id} value={str('body')} onChange={(e) => set('body', e.target.value)} />}</Field>
        </div>
      )}
      {step.type !== 'branch' && target('next', t('journeys.then'))}
    </div>
  );
}

function Enrolments({ id }: { id: string }) {
  const t = useTranslations('marketing');
  const stats = useMk<Stats>(`/marketing/journeys/${id}/stats`);
  const list = useMk<Enrolment[]>(`/marketing/journeys/${id}/enrolments`);
  const exit = useMkAction((eid: string) => api.post(`/marketing/journeys/enrolments/${eid}/exit`));
  return (
    <div className="flex flex-col gap-2">
      {stats.data && <dl className="grid grid-cols-5 gap-2 text-center text-sm">{(['enrolled', 'active', 'completed', 'goalReached', 'exited'] as const).map((k) => <div key={k} className="rounded border border-border p-2"><dt className="text-xs text-fg-muted">{t(`journeys.stats.${k}`)}</dt><dd className="font-semibold">{stats.data![k]}</dd></div>)}</dl>}
      {list.isLoading ? <Skeleton className="h-8" /> : (
        <ul className="flex flex-col gap-1 text-sm">
          {list.data?.map((e) => (
            <li key={e.id} className="flex items-center gap-2">
              <span className="font-mono text-xs text-fg-muted">{e.personId.slice(0, 8)}</span>
              <Tag color={e.status === 'active' ? 'blue' : e.status === 'goal_reached' ? 'green' : 'gray'}>{t(`journeys.enrolStatus.${e.status}`)}</Tag>
              {e.currentStep && <span className="text-fg-muted">{t('journeys.atStep', { step: e.currentStep })}</span>}
              {e.exitReason && <span className="text-fg-muted">{e.exitReason}</span>}
              {e.status === 'active' && <Button size="sm" variant="ghost" className="ml-auto" onClick={() => exit.mutate(e.id)}>{t('journeys.exit')}</Button>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function JourneysPage() {
  const t = useTranslations('marketing');
  const journeys = useRecords<Journey>('journey');
  const segments = useRecords<{ name: string }>('segment');
  const forms = useRecords<{ name: string }>('marketingForm');
  const [editing, setEditing] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [entry, setEntry] = useState<Journey['entry']>({ kind: 'manual' });
  const [steps, setSteps] = useState<JourneyStep[]>([]);
  const [start, setStart] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [enrolView, setEnrolView] = useState<string | null>(null);
  const [live, setLive] = useState(false);
  const enrolments = useMk<Enrolment[]>(editing ? `/marketing/journeys/${editing}/enrolments` : null);
  const counts: Record<string, number> = {};
  for (const e of enrolments.data ?? []) if (e.status === 'active' && e.currentStep) counts[e.currentStep] = (counts[e.currentStep] ?? 0) + 1;
  const selectedStep = steps.find((x) => x.id === selected) ?? null;
  const definition: JourneyDefinition = { start: start ?? steps[0]?.id ?? null, steps };
  const problems = steps.length ? validateJourney(definition) : [];

  const reset = () => { setEditing(null); setName(''); setEntry({ kind: 'manual' }); setSteps([]); setStart(null); setSelected(null); };
  const save = useMkAction(() => (editing ? api.patch(`/records/journey/${editing}`, { name, entry, definition }) : api.post('/records/journey', { name, entry, definition })), { success: t('journeys.saved'), onDone: reset });
  const act = useMkAction(({ id, verb }: { id: string; verb: 'activate' | 'pause' | 'archive' }) => api.post(`/marketing/journeys/${id}/${verb}`));
  const addStep = (type: JourneyStep['type']) => {
    const id = nextStepId(steps);
    const prev = steps[steps.length - 1];
    // Chain the new step after the previous one so a simple journey is a straight line.
    setSteps([...steps.map((s) => (prev && s.id === prev.id && s.type !== 'branch' && !s.next ? { ...s, next: id } : s)), { id, type, settings: type === 'branch' ? {} : {}, next: null, ...(type === 'branch' ? { condition: { kind: 'engagement' as const, event: 'email_opened' as const } } : {}) }]);
    setSelected(id);
  };
  const load = (j: Journey) => { setEditing(j.id); setName(j.name); setEntry(j.entry ?? { kind: 'manual' }); setSteps(j.definition?.steps ?? []); setStart(j.definition?.start ?? null); setSelected(null); };

  return (
    <MarketingFrame title={t('journeys.title')} section="journeys">
      <p className="text-sm text-fg-muted">{t('journeys.intro')}</p>
      <Card className="flex flex-col gap-3">
        <div className="flex items-center gap-3">
          <h2 className="text-md font-semibold">{editing ? t('journeys.edit') : t('journeys.new')}</h2>
          {editing && (
            <div role="tablist" aria-label={t('journeys.view')} className="ml-auto inline-flex gap-0.5 rounded-[9px] bg-seg-track p-0.5">
              {(['edit', 'live'] as const).map((m) => <button key={m} type="button" role="tab" aria-selected={(m === 'live') === live} onClick={() => setLive(m === 'live')} className={`h-7 rounded-[7px] px-3 text-[13px] ${(m === 'live') === live ? 'bg-surface font-semibold text-ink shadow-[0_1px_2px_rgb(16_24_40/0.08)]' : 'font-medium text-slate-strong'}`}>{t(`journeys.mode.${m}`)}</button>)}
            </div>
          )}
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label={t('journeys.name')}>{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
          <Field label={t('journeys.entry')}>{(id) => <Select id={id} value={entry.kind} onValueChange={(kind) => setEntry({ kind })} options={['manual', 'segment', 'form', 'event'].map((k) => ({ value: k, label: t(`journeys.entryKind.${k}`) }))} />}</Field>
          {entry.kind === 'segment' && <Field label={t('journeys.segment')}>{(id) => <Select id={id} value={entry.segmentId} placeholder={t('journeys.pick')} onValueChange={(segmentId) => setEntry({ kind: 'segment', segmentId })} options={(segments.data ?? []).map((s) => ({ value: s.id, label: s.name }))} />}</Field>}
          {entry.kind === 'form' && <Field label={t('journeys.form')}>{(id) => <Select id={id} value={entry.formId} placeholder={t('journeys.pick')} onValueChange={(formId) => setEntry({ kind: 'form', formId })} options={(forms.data ?? []).map((s) => ({ value: s.id, label: s.name }))} />}</Field>}
          {entry.kind === 'event' && <Field label={t('journeys.event')}>{(id) => <Select id={id} value={entry.event} placeholder={t('journeys.pickEvent')} onValueChange={(event) => setEntry({ kind: 'event', event })} options={ENTRY_EVENTS.map((e) => ({ value: e, label: t(`events.${e}`) }))} />}</Field>}
        </div>
        <div className="grid grid-cols-[minmax(0,1fr)_340px] overflow-hidden rounded-[12px] shadow-[0_0_0_1px_var(--k-ring)] max-lg:grid-cols-1">
          <JourneyCanvas start={definition.start} steps={steps} selected={selected} onSelect={setSelected} counts={live ? counts : undefined} />
          <aside aria-label={t('journeys.stepPanel')} className="border-l border-ring bg-surface p-5 max-lg:border-t max-lg:border-l-0">
            {selectedStep ? (
              <div className="flex flex-col gap-3">
                <span className="text-[11px] font-medium tracking-[0.06em] text-slate">{`${t('journeys.step')} · ${t(`journeys.type.${selectedStep.type}`)}`.toUpperCase()}</span>
                <StepEditor step={selectedStep} steps={steps} onChange={(x) => setSteps(steps.map((y) => (y.id === selectedStep.id ? x : y)))} onRemove={() => { setSteps(steps.filter((y) => y.id !== selectedStep.id).map((y) => ({ ...y, next: y.next === selectedStep.id ? null : y.next, yes: y.yes === selectedStep.id ? null : y.yes, no: y.no === selectedStep.id ? null : y.no, timeoutNext: y.timeoutNext === selectedStep.id ? null : y.timeoutNext }))); setSelected(null); }} />
              </div>
            ) : <p className="m-0 text-[13.5px] text-slate">{live ? t('journeys.liveHint') : t('journeys.pickStepHint')}</p>}
          </aside>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select aria-label={t('journeys.addStep')} placeholder={t('journeys.addStep')} onValueChange={(v) => addStep(v as JourneyStep['type'])} options={JOURNEY_STEP_TYPES.map((x) => ({ value: x, label: t(`journeys.type.${x}`) }))} />
          {steps.length > 0 && <Select aria-label={t('journeys.startAt')} value={definition.start ?? undefined} onValueChange={setStart} options={steps.map((s) => ({ value: s.id, label: `${t('journeys.startAt')}: ${s.id}` }))} />}
        </div>
        {problems.length > 0 && <Banner tone="warning" title={t('journeys.problems')}><ul className="list-disc pl-4">{problems.map((p) => <li key={p}>{p}</li>)}</ul></Banner>}
        <div className="flex gap-2">
          <Button variant="primary" disabled={!name.trim()} onClick={() => save.mutate(undefined)}>{t('journeys.save')}</Button>
          {editing && <Button variant="ghost" onClick={reset}>{t('journeys.cancel')}</Button>}
        </div>
      </Card>

      {journeys.isLoading ? <Skeleton className="h-24" /> : journeys.data?.map((j) => (
        <Card key={j.id} className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <strong>{j.name}</strong>
            <Tag color={j.status === 'active' ? 'green' : j.status === 'paused' ? 'orange' : 'gray'}>{t(`journeys.status.${j.status}`)}</Tag>
            <span className="ml-auto flex gap-2">
              <Button size="sm" onClick={() => load(j)}>{t('journeys.edit')}</Button>
              {j.status !== 'active' && <Button size="sm" variant="primary" onClick={() => act.mutate({ id: j.id, verb: 'activate' })}>{t('journeys.activate')}</Button>}
              {j.status === 'active' && <Button size="sm" onClick={() => act.mutate({ id: j.id, verb: 'pause' })}>{t('journeys.pause')}</Button>}
              <Button size="sm" variant="ghost" onClick={() => setEnrolView(enrolView === j.id ? null : j.id)}>{t('journeys.enrolments')}</Button>
            </span>
          </div>
          {enrolView === j.id && <Enrolments id={j.id} />}
        </Card>
      ))}
    </MarketingFrame>
  );
}
