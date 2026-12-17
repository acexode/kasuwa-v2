'use client';

import { PageTitle } from '@/shell/page-chrome';
import { useQuery } from '@tanstack/react-query';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useState, type ReactNode } from 'react';
import { JourneyDefinition, validateJourney, type JourneyStep } from '@kasuwa/shared';
import { Banner, ClockIcon, ExitIcon, Field, Input, PauseIcon, Select, Skeleton, Textarea, CheckIcon, cn } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { useFormat } from '@/lib/preferences';
import { qk } from '@/lib/query-client';
import { MarketingNav } from './marketing-nav';
import { useMk, useMkAction, useRecords } from './hooks';
import { JourneyPeopleCard } from './journey-people-card';
import { JourneyTree, STEP_CHIP, type Slot, type StepLive } from './journey-tree';
import { JOURNEY_TEMPLATES } from './journey-templates';
import { TestSendButton } from './test-send-button';
import { eyebrow } from '@/features/relay/detail-ui';
import { Crumbs, Pill, RelayPage, Seg, relBtn, relPrimary, type PillTone } from '@/features/relay/relay-ui';

type Entry = { kind: string; segmentId?: string; formId?: string; event?: string };
type Goal = { kind: string; segmentId?: string; event?: string; filter?: Record<string, unknown> } | null;
type JourneyRec = { id: string; name: string; status: string; entry: Entry | null; definition: JourneyDefinition; goal: Goal };
type Live = { skippedWeek: number; skippedNoNumber?: number; enrolled: number; active: number; goalReached: number; steps: Record<string, StepLive>; exits: { reason: string | null; n: number }[]; sends: number; status: string };
type Template = { id: string; name: string; language: string; category: string; status: string; components: { type: string; text?: string; buttons?: { text: string }[] }[] };
type Rate = { unitMinor: number; currencyCode: string };
type Versions = { current: number; hasDraft: boolean; versions: { version: number; publishedAt: string; steps: number; entered: number; active: number; current: boolean }[] };
type DraftOut = { version: number; status: string; draft: { name?: string; entry: Entry | null; definition: JourneyDefinition; goal: Goal } | null };

const ENTRY_EVENTS = ['email_opened', 'email_clicked', 'form_submitted', 'page_visited', 'event_registered'] as const;
const TONE: Record<string, PillTone> = { active: 'jade', paused: 'champagne', draft: 'neutral', archived: 'neutral' };
/** What a `{{n}}` blank can be filled with: merge fields the sender can resolve for every contact. */
const MERGE = [
  { key: 'first', value: '{{person.name.firstName|there}}' },
  { key: 'last', value: '{{person.name.lastName}}' },
  { key: 'full', value: '{{person.name.firstName}} {{person.name.lastName}}' },
  { key: 'job', value: '{{person.jobTitle}}' },
  { key: 'city', value: '{{person.city}}' },
  { key: 'journey', value: '{{journey.name}}' },
] as const;

export const nextStepId = (steps: JourneyStep[]): string => {
  let n = steps.length + 1;
  while (steps.some((s) => s.id === `s${n}`)) n++;
  return `s${n}`;
};

/** Stored journeys may leave `settings` out; the editor always has an object to read and write. */
const norm = (steps: JourneyStep[] | undefined): JourneyStep[] => (steps ?? []).map((s) => ({ ...s, settings: s.settings ?? {} }));
const str = (s: JourneyStep, k: string) => String(s.settings[k] ?? '');
const minutesLabel = (s: JourneyStep): { days: number; hours: number } => ({ days: Number(s.settings.days ?? 0), hours: Number(s.settings.hours ?? 0) });

function PanelHead({ title, right }: { title: string; right?: string }) {
  return <div className="flex items-baseline justify-between gap-3"><h2 className="m-0 text-lg font-semibold">{title}</h2>{right && <span className="text-[13px] text-slate">{right}</span>}</div>;
}
const Row = ({ label, value, strong }: { label: ReactNode; value: ReactNode; strong?: boolean }) => (
  <div className="flex justify-between gap-3 py-1.5 text-[14px]"><span className="text-slate-strong">{label}</span><span className={cn('tabular-nums', strong && 'font-semibold')}>{value}</span></div>
);

export function JourneyBuilderPage({ id }: { id?: string }) {
  const t = useTranslations('mktA.journey');
  const router = useRouter();
  const search = useSearchParams();
  const f = useFormat();
  const tenant = getTenant();
  const saved = useQuery({ queryKey: qk(tenant, 'marketing', 'journey', id ?? 'new'), enabled: !!id, queryFn: async () => (await api.get<{ data: JourneyRec }>(`/records/journey/${id}`)).data });
  const [versionFilter, setVersionFilter] = useState<number | null>(null);
  const live = useMk<Live>(id ? `/marketing/journeys/${id}/live${versionFilter ? `?version=${versionFilter}` : ''}` : null);
  const versions = useMk<Versions>(id ? `/marketing/journeys/${id}/versions` : null);
  const draftQ = useMk<DraftOut>(id ? `/marketing/journeys/${id}/draft` : null);
  const stats = useMk<{ enrolled: number; active: number; goalReached: number }>(id ? `/marketing/journeys/${id}/stats` : null);
  const segments = useRecords<{ name: string }>('segment');
  const forms = useRecords<{ name: string }>('marketingForm');
  const templates = useMk<Template[]>('/channels/templates?channel=WHATSAPP');
  const quiet = useMk<{ window: { start: string; end: string; timeZone: string } }>('/consent/quiet-hours');
  const waRate = useMk<Rate>('/marketing/broadcasts/rate/whatsapp');
  const smsRate = useMk<Rate>('/marketing/broadcasts/rate/sms');

  const [name, setName] = useState('');
  const [entry, setEntry] = useState<Entry>({ kind: 'manual' });
  const [steps, setSteps] = useState<JourneyStep[]>([]);
  const [start, setStart] = useState<string | null>(null);
  const [goal, setGoal] = useState<Goal>(null);
  const [selected, setSelected] = useState<string | null>(search.get('step'));
  const [mode, setMode] = useState<'build' | 'results'>(search.get('view') === 'results' ? 'results' : 'build');
  const [initial, setInitial] = useState('');
  const [loaded, setLoaded] = useState(!id);
  const snapshot = JSON.stringify([name, entry, start, steps, goal]);
  const dirty = loaded && snapshot !== initial;
  const status = saved.data?.status ?? 'draft';
  // A live journey is never edited in place: changes are kept as a draft of the next version until they are published.
  const isLive = status === 'active' || status === 'paused';
  const version = versions.data?.current ?? draftQ.data?.version ?? 1;

  useEffect(() => {
    if (id) {
      if (!saved.data || loaded || saved.isFetching) return;
      const d = saved.data;
      if ((d.status === 'active' || d.status === 'paused') && !draftQ.data) return;
      const dr = d.status === 'active' || d.status === 'paused' ? draftQ.data?.draft ?? null : null;
      const src = dr ? { name: dr.name ?? d.name, entry: dr.entry, definition: dr.definition, goal: dr.goal } : d;
      setName(src.name); setEntry(src.entry ?? { kind: 'manual' }); setSteps(norm(src.definition?.steps)); setStart(src.definition?.start ?? null); setGoal(src.goal ?? null);
      setInitial(JSON.stringify([d.name, d.entry ?? { kind: 'manual' }, d.definition?.start ?? null, norm(d.definition?.steps), d.goal ?? null]));
      setLoaded(true);
      return;
    }
    // A new journey starts empty, from a template, or from a segment (the "Use in…" menu).
    const tpl = JOURNEY_TEMPLATES.find((x) => x.key === search.get('template'));
    const seg = search.get('segment');
    const e: Entry = seg ? { kind: 'segment', segmentId: seg } : { kind: 'manual' };
    const st = tpl ? tpl.steps : [];
    setEntry(e); setSteps(st); setStart(st[0]?.id ?? null); setName(tpl ? t(`templates.${tpl.key}`) : '');
    setInitial(JSON.stringify([tpl ? t(`templates.${tpl.key}`) : '', e, st[0]?.id ?? null, st, null]));
    setLoaded(true);
  }, [id, saved.data, saved.isFetching, draftQ.data]);

  const definition: JourneyDefinition = { start: start ?? steps[0]?.id ?? null, steps };
  const problems = steps.length ? validateJourney(definition) : [];
  const body = () => ({ name: name.trim(), entry, definition, goal });
  const save = useMkAction(async (activate: boolean) => {
    const r = id ? await api.patch<{ data: { id: string } }>(`/records/journey/${id}`, body()) : await api.post<{ data: { id: string } }>('/records/journey', { ...body(), status: 'draft' });
    if (activate && status !== 'active') await api.post(`/marketing/journeys/${r.data.id}/activate`);
    return r.data.id;
  }, { success: t('saved'), onDone: (jid) => { setInitial(snapshot); if (!id) router.replace(`/${tenant}/marketing/journeys/${jid}`); } });
  const pause = useMkAction((verb: 'pause' | 'activate') => api.post(`/marketing/journeys/${id}/${verb}`));
  const draftBody = () => ({ name: name.trim() || undefined, entry, definition, goal });
  // Edits to a live journey are kept as the draft of its next version as they are made.
  useEffect(() => {
    if (!id || !isLive || !loaded || !dirty) return;
    const h = setTimeout(() => { api.put(`/marketing/journeys/${id}/draft`, draftBody()).catch(() => undefined); }, 800);
    return () => clearTimeout(h);
  }, [snapshot, loaded, dirty, isLive, id]);
  const reload = async () => { setLoaded(false); setSelected(null); await Promise.all([saved.refetch(), draftQ.refetch(), versions.refetch()]); };
  const publishChanges = useMkAction(async () => {
    await api.put(`/marketing/journeys/${id}/draft`, draftBody());
    return (await api.post<{ data: { version: number } }>(`/marketing/journeys/${id}/publish-changes`)).data.version;
  }, { success: t('versionPublished'), onDone: () => void reload() });
  const discard = useMkAction(() => api.delete(`/marketing/journeys/${id}/draft`), { success: t('draftDiscarded'), onDone: () => void reload() });

  const insert = (after: { id: string; slot: Slot } | 'start', type: JourneyStep['type']) => {
    const nid = nextStepId(steps);
    const fresh: JourneyStep = { id: nid, type, settings: {}, next: null, ...(type === 'branch' ? { condition: { kind: 'engagement' as const, event: 'email_opened' as const }, yes: null, no: null } : {}) };
    if (after === 'start') { setSteps([...steps, { ...fresh, next: start }]); setStart(nid); setSelected(nid); return; }
    const prev = steps.find((s) => s.id === after.id)!;
    const inherited = (prev[after.slot] as string | null | undefined) ?? null;
    if (type !== 'branch') fresh.next = inherited;
    setSteps([...steps.map((s) => (s.id === after.id ? { ...s, [after.slot]: nid } : s)), fresh]);
    setSelected(nid);
  };
  const remove = (sid: string) => {
    const gone = steps.find((s) => s.id === sid);
    const after = gone ? (gone.type === 'branch' ? null : gone.next ?? null) : null;
    setSteps(steps.filter((s) => s.id !== sid).map((s) => ({ ...s, next: s.next === sid ? after : s.next, yes: s.yes === sid ? after : s.yes, no: s.no === sid ? after : s.no, timeoutNext: s.timeoutNext === sid ? after : s.timeoutNext })));
    if (start === sid) setStart(after);
    setSelected(null);
  };
  const patch = (s: JourneyStep) => setSteps(steps.map((x) => (x.id === s.id ? s : x)));

  const win = quiet.data?.window;
  const quietText = win ? `${win.end}–${win.start}` : null;
  const tz = win?.timeZone === 'Africa/Lagos' ? 'WAT' : (win?.timeZone ?? '');
  const tplByName = (n: string) => templates.data?.find((x) => x.name === n);
  const goalText = goal?.kind === 'engagement' && goal.event ? t(`goalEvent.${goal.event}`) : goal?.kind === 'segment' ? t('goalSegment') : goal ? t('goalCustom') : null;

  const describe = (s: JourneyStep): { title: string; sub: ReactNode } => {
    const nm = str(s, 'name');
    switch (s.type) {
      case 'send_whatsapp': { const tn = (s.settings.template as { name?: string } | undefined)?.name; return { title: nm || t('def.whatsapp'), sub: tn ? t('sub.template', { name: tn, category: tplByName(tn) ? t(`category.${tplByName(tn)!.category}`) : '—' }) : t('sub.freeText') }; }
      case 'send_sms': return { title: nm || t('def.sms'), sub: str(s, 'text').slice(0, 60) || t('sub.noText') };
      case 'send_email': return { title: nm || str(s, 'subject') || t('def.email'), sub: t('sub.fromEmail', { from: str(s, 'fromEmail') || '—' }) };
      case 'wait': { const m = minutesLabel(s); return { title: nm || (m.hours && !m.days ? t('def.waitHours', { count: m.hours }) : t('def.waitDays', { count: m.days || 1 })), sub: quietText ? t('sub.holds', { window: quietText }) : '' }; }
      case 'wait_until_event': return { title: nm || t('def.waitEvent', { event: t(`event.${str(s, 'event') || 'email_clicked'}`) }), sub: t('sub.timeout', { hours: Math.round(Number(s.settings.timeoutMinutes ?? 0) / 60) || 72 }) };
      case 'branch': { const c = s.condition; return { title: nm || (c?.kind === 'engagement' ? t('def.didEvent', { event: t(`event.${c.event}`) }) : c?.kind === 'score' ? t('def.scoreAtLeast', { min: c.min }) : t('def.fieldMatches')), sub: '' }; }
      case 'notify_owner': return { title: nm || str(s, 'title') || t('def.task'), sub: str(s, 'body') };
      case 'update_field': return { title: nm || t('def.setField', { field: str(s, 'field') || '—' }), sub: '' };
      case 'add_to_list': return { title: nm || t('def.addToList'), sub: '' };
    }
  };
  // The live counts show on the cards in Build mode too (the design's card footers); Results mode adds the waiting and checked lines.
  const stepStats = (s: JourneyStep, l: StepLive | undefined): ReactNode => {
    if (!live.data || !l) return null;
    const n = (x: number | undefined) => f.number(x ?? 0);
    if (s.type === 'send_whatsapp') return t('stats.whatsapp', { sent: n(l.sent), delivered: n(l.delivered), read: n(l.read) });
    if (s.type === 'send_email') return t('stats.email', { sent: n(l.sent), pct: l.sent ? Math.round(((l.opened ?? 0) / l.sent) * 100) : 0 });
    if (s.type === 'send_sms') return t('stats.sms', { sent: n(l.sent), clicked: n(l.clicked) });
    if (s.type === 'notify_owner') return t('stats.created', { n: n(l.reached) });
    if (mode !== 'results') return null;
    if (s.type === 'branch') return t('stats.checked', { n: n(l.reached) });
    if (s.type === 'wait' || s.type === 'wait_until_event') return t('stats.waiting', { n: n(l.waiting), reached: n(l.reached) });
    return t('stats.reached', { n: n(l.reached) });
  };
  const L = live.data;
  const entryTitle = entry.kind === 'segment' ? t('trigger.segment', { name: segments.data?.find((s) => s.id === entry.segmentId)?.name ?? '—' }) : entry.kind === 'form' ? t('trigger.form', { name: forms.data?.find((s) => s.id === entry.formId)?.name ?? '—' }) : entry.kind === 'event' ? t('trigger.event', { event: t(`event.${entry.event ?? 'form_submitted'}`) }) : t('trigger.manual');
  const enrolled = stats.data?.enrolled ?? 0;
  const pct = enrolled ? Math.round(((stats.data?.goalReached ?? 0) / enrolled) * 100) : 0;
  const sel = steps.find((s) => s.id === selected) ?? null;

  const panel = (() => {
    if (selected === 'trigger') return <TriggerPanel entry={entry} onChange={setEntry} segments={segments.data ?? []} forms={forms.data ?? []} />;
    if (selected === 'goal') return <GoalPanel goal={goal} onChange={setGoal} segments={segments.data ?? []} />;
    if (sel && mode === 'results') return <ResultsPanel step={sel} live={L?.steps[sel.id]} describe={describe} cost={sel.type === 'send_whatsapp' ? waRate.data : sel.type === 'send_sms' ? smsRate.data : undefined} />;
    if (sel) {
      const index = steps.indexOf(sel);
      return <StepPanel step={sel} steps={steps} index={index} total={steps.length} onChange={patch} onRemove={() => remove(sel.id)} templates={templates.data ?? []} rate={sel.type === 'send_whatsapp' ? waRate.data : sel.type === 'send_sms' ? smsRate.data : undefined} skipped={L?.skippedWeek ?? 0} />;
    }
    return (
      <section className="flex flex-col gap-3 rounded-card bg-surface p-5 shadow-[0_0_0_1px_var(--k-ring)]">
        <PanelHead title={t(mode === 'results' ? 'panel.resultsTitle' : 'panel.buildTitle')} />
        {mode === 'results' && L ? (
          <div className="flex flex-col">
            <Row label={t('stats.enrolled')} value={f.number(L.enrolled)} strong /><Row label={t('stats.inNow')} value={f.number(L.active)} /><Row label={t('stats.goal')} value={f.number(L.goalReached)} /><Row label={t('stats.skipped')} value={t('stats.thisWeek', { n: f.number(L.skippedWeek) })} />
          </div>
        ) : <p className="m-0 text-[14px] text-slate-strong">{t('panel.pickStep')}</p>}
        <p className="m-0 text-[12px] text-slate">{t('panel.note')}</p>
      </section>
    );
  })();

  if ((id && !loaded) || !loaded) return <RelayPage><MarketingNav current="journeys" /><Skeleton className="h-64" /></RelayPage>;
  const title = name.trim() || t('untitled');

  return (
    <RelayPage>
      <MarketingNav current="journeys" />
      <PageTitle>{title}</PageTitle>
      <div className="flex flex-wrap items-start gap-4">
        <div className="flex min-w-0 flex-[1_1_360px] flex-col gap-1.5">
          <Crumbs items={[{ label: t('crumb.marketing'), href: `/${tenant}/marketing/journeys` }, { label: t('crumb.journeys'), href: `/${tenant}/marketing/journeys` }, title]} />
          <div className="flex flex-wrap items-center gap-3">
            <input aria-label={t('name')} placeholder={t('namePlaceholder')} value={name} onChange={(e) => setName(e.target.value)} className="m-0 min-w-[8ch] max-w-full flex-[0_1_auto] bg-transparent [field-sizing:content] text-2xl leading-[1.25] font-semibold tracking-[-0.02em] outline-none focus-visible:ring-2 focus-visible:ring-focus placeholder:text-text-disabled" />
            {id && <Pill tone={TONE[status] ?? 'neutral'}>{t(`status.${status}`)}</Pill>}
            {id && isLive && <Pill tone="neutral">{t('version', { n: version })}</Pill>}
            {dirty && <Pill tone="champagne">{isLive ? t('unpublishedNext', { n: version + 1 }) : t('unpublished')}</Pill>}
          </div>
          {id && <span className="text-md text-slate tabular-nums">{goalText ? t('sub.withGoal', { active: f.number(stats.data?.active ?? 0), enrolled: f.number(enrolled), goal: goalText.toLowerCase(), pct }) : t('sub.noGoal', { active: f.number(stats.data?.active ?? 0), enrolled: f.number(enrolled) })}</span>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {id && mode === 'results' && (versions.data?.versions.length ?? 0) > 1 && (
            <Select aria-label={t('versionFilter.label')} className="w-44" searchable={false} value={String(versionFilter ?? 'all')} onValueChange={(v) => setVersionFilter(v === 'all' ? null : Number(v))}
              options={[{ value: 'all', label: t('versionFilter.all') }, ...versions.data!.versions.map((v) => ({ value: String(v.version), label: t('versionFilter.one', { n: v.version, entered: f.number(v.entered) }) }))]} />
          )}
          {id && <Seg size={32} label={t('mode.label')} value={mode} onChange={setMode} options={[{ value: 'build', label: t('mode.build') }, { value: 'results', label: t('mode.results') }]} />}
          {id && status === 'active' && <button type="button" className={relBtn} onClick={() => pause.mutate('pause')}><PauseIcon size={16} aria-hidden />{t('pause')}</button>}
          {id && status === 'paused' && <button type="button" className={relBtn} onClick={() => pause.mutate('activate')}>{t('resume')}</button>}
          {isLive && dirty && <button type="button" className={relBtn} disabled={discard.isPending} onClick={() => discard.mutate(undefined)}>{t('discardChanges')}</button>}
          {!isLive && <button type="button" className={relBtn} disabled={!name.trim() || save.isPending} onClick={() => save.mutate(false)}>{t('saveDraft')}</button>}
          {isLive
            ? <button type="button" className={relPrimary} disabled={!name.trim() || !dirty || problems.length > 0 || publishChanges.isPending} onClick={() => publishChanges.mutate(undefined)}>{t('publish')}</button>
            : <button type="button" className={relPrimary} disabled={!name.trim() || problems.length > 0 || save.isPending} onClick={() => save.mutate(true)}>{t('activate')}</button>}
        </div>
      </div>
      <div className="flex flex-wrap gap-x-6 gap-y-1 text-[13px] text-slate">
        {quietText && <span className="inline-flex items-center gap-1.5"><ClockIcon size={14} aria-hidden />{t('strip.quiet')} <b className="font-semibold text-ink">{quietText} {tz}</b>: {t('strip.quietBody')}</span>}
        <span className="inline-flex items-center gap-1.5"><ExitIcon size={14} aria-hidden />{t('strip.exit')}</span>
        {goalText && <span className="inline-flex items-center gap-1.5"><CheckIcon size={14} aria-hidden />{t('strip.goal', { goal: goalText.toLowerCase() })}</span>}
      </div>
      {problems.length > 0 && <Banner tone="warning" title={t('problems')}><ul className="list-disc pl-4">{problems.map((p) => <li key={p}>{p}</li>)}</ul></Banner>}
      <div className="grid grid-cols-[minmax(0,1fr)_380px] items-start gap-5 max-lg:grid-cols-1">
        <JourneyTree
          start={definition.start} steps={steps} selected={selected} onSelect={(sid) => setSelected(sid === selected ? null : sid)} describe={describe} live={L?.steps} stats={stepStats}
          onInsert={mode === 'build' ? insert : undefined}
          trigger={{ title: entryTitle, sub: entry.kind === 'segment' ? t('trigger.segmentSub') : entry.kind === 'manual' ? t('trigger.manualSub') : '', stats: L ? (L.skippedNoNumber ? t('stats.enteredSkipped', { n: f.number(L.enrolled), skipped: f.number(L.skippedNoNumber) }) : t('stats.entered', { n: f.number(L.enrolled) })) : undefined }}
          triggerSelected={selected === 'trigger'} onSelectTrigger={() => setSelected(selected === 'trigger' ? null : 'trigger')}
          goal={goalText ? { title: goalText, sub: t('goalSub'), stats: L ? t('stats.goalReached', { n: f.number(L.goalReached), pct }) : undefined } : { title: t('goalNone'), sub: t('goalNoneSub') }}
          goalSelected={selected === 'goal'} onSelectGoal={() => setSelected(selected === 'goal' ? null : 'goal')}
          edgeLabel={L ? (s, slot, l) => { const total = (l?.yes ?? 0) + (l?.no ?? 0); const n = slot === 'yes' ? l?.yes ?? 0 : l?.no ?? 0; return `${t(`edge.${slot}`)} · ${total ? Math.round((n / total) * 100) : 0}%`; } : undefined}
        />
        <div className="flex min-w-0 flex-col gap-5">
          {panel}
          {id && mode === 'results' && <JourneyPeopleCard journeyId={id} />}
        </div>
      </div>
    </RelayPage>
  );
}

function TriggerPanel({ entry, onChange, segments, forms }: { entry: Entry; onChange: (e: Entry) => void; segments: { id: string; name: string }[]; forms: { id: string; name: string }[] }) {
  const t = useTranslations('mktA.journey');
  return (
    <section className="flex flex-col gap-3 rounded-card bg-surface p-5 shadow-[0_0_0_1px_var(--k-ring)]">
      <PanelHead title={t('chip.trigger')} />
      <Field label={t('entry.label')}>{(fid) => <Select id={fid} value={entry.kind} searchable={false} onValueChange={(kind) => onChange({ kind })} options={['segment', 'form', 'event', 'manual'].map((k) => ({ value: k, label: t(`entryKind.${k}`) }))} />}</Field>
      {entry.kind === 'segment' && <Field label={t('entry.segment')}>{(fid) => <Select id={fid} value={entry.segmentId} placeholder={t('entry.pick')} onValueChange={(segmentId) => onChange({ kind: 'segment', segmentId })} options={segments.map((s) => ({ value: s.id, label: s.name }))} />}</Field>}
      {entry.kind === 'form' && <Field label={t('entry.form')}>{(fid) => <Select id={fid} value={entry.formId} placeholder={t('entry.pick')} onValueChange={(formId) => onChange({ kind: 'form', formId })} options={forms.map((s) => ({ value: s.id, label: s.name }))} />}</Field>}
      {entry.kind === 'event' && <Field label={t('entry.event')}>{(fid) => <Select id={fid} value={entry.event} placeholder={t('entry.pick')} searchable={false} onValueChange={(event) => onChange({ kind: 'event', event })} options={ENTRY_EVENTS.map((e) => ({ value: e, label: t(`event.${e}`) }))} />}</Field>}
      <p className="m-0 text-[12px] text-slate">{t('entry.note')}</p>
    </section>
  );
}

function GoalPanel({ goal, onChange, segments }: { goal: Goal; onChange: (g: Goal) => void; segments: { id: string; name: string }[] }) {
  const t = useTranslations('mktA.journey');
  return (
    <section className="flex flex-col gap-3 rounded-card bg-surface p-5 shadow-[0_0_0_1px_var(--k-ring)]">
      <PanelHead title={t('chip.goal')} />
      <Field label={t('goalPanel.kind')}>{(fid) => <Select id={fid} value={goal?.kind ?? 'none'} searchable={false} onValueChange={(kind) => onChange(kind === 'none' ? null : kind === 'engagement' ? { kind, event: 'form_submitted' } : kind === 'segment' ? { kind } : goal)} options={[{ value: 'none', label: t('goalPanel.none') }, { value: 'engagement', label: t('goalPanel.engagement') }, { value: 'segment', label: t('goalPanel.segment') }]} />}</Field>
      {goal?.kind === 'engagement' && <Field label={t('entry.event')}>{(fid) => <Select id={fid} value={goal.event} searchable={false} onValueChange={(event) => onChange({ kind: 'engagement', event })} options={ENTRY_EVENTS.map((e) => ({ value: e, label: t(`goalEvent.${e}`) }))} />}</Field>}
      {goal?.kind === 'segment' && <Field label={t('goalPanel.segmentLabel')}>{(fid) => <Select id={fid} value={goal.segmentId} placeholder={t('entry.pick')} onValueChange={(segmentId) => onChange({ kind: 'segment', segmentId })} options={segments.map((s) => ({ value: s.id, label: s.name }))} />}</Field>}
      <p className="m-0 text-[12px] text-slate">{t('goalPanel.note')}</p>
    </section>
  );
}

function ResultsPanel({ step, live, describe, cost }: { step: JourneyStep; live: StepLive | undefined; describe: (s: JourneyStep) => { title: string; sub: ReactNode }; cost: Rate | undefined }) {
  const t = useTranslations('mktA.journey');
  const f = useFormat();
  const d = describe(step);
  const n = (x: number | undefined) => f.number(x ?? 0);
  const pct = (x: number, tot: number) => (tot ? `${Math.round((x / tot) * 1000) / 10}%` : '—');
  return (
    <section className="flex flex-col gap-3 rounded-card bg-surface p-5 shadow-[0_0_0_1px_var(--k-ring)]">
      <span className={eyebrow}>{t('panel.stepOf', { type: t(`chip.${STEP_CHIP[step.type]}`).toUpperCase() })}</span>
      <h2 className="m-0 text-lg font-semibold">{d.title}</h2>
      <div className="flex flex-col divide-y divide-divider">
        <Row label={t('stats.reachedLabel')} value={n(live?.reached)} strong />
        {step.type === 'branch' && <><Row label={t('edge.yes')} value={<>{n(live?.yes)} <span className="text-slate">{pct(live?.yes ?? 0, (live?.yes ?? 0) + (live?.no ?? 0))}</span></>} strong /><Row label={t('edge.no')} value={<>{n(live?.no)} <span className="text-slate">{pct(live?.no ?? 0, (live?.yes ?? 0) + (live?.no ?? 0))}</span></>} strong /></>}
        {(step.type === 'send_whatsapp' || step.type === 'send_sms' || step.type === 'send_email') && <><Row label={t('stats.sentLabel')} value={n(live?.sent)} strong /><Row label={t('stats.failedLabel')} value={n(live?.failed)} /></>}
        <Row label={t('stats.waitingLabel')} value={n(live?.waiting)} />
      </div>
      {cost && (live?.sent ?? 0) > 0 && <p className="m-0 rounded-[10px] bg-surface-sunken p-3 text-[13px]"><b className="font-semibold">{t('stats.costSoFar')}</b><br />{f.money({ amountMinor: String(Math.round(cost.unitMinor * (live?.sent ?? 0))), currencyCode: cost.currencyCode })} · {t('stats.listRate')}</p>}
      <p className="m-0 text-[12px] text-slate">{t('panel.note')}</p>
    </section>
  );
}

function StepPanel({ step, steps, index, total, onChange, onRemove, templates, rate, skipped }: { step: JourneyStep; steps: JourneyStep[]; index: number; total: number; onChange: (s: JourneyStep) => void; onRemove: () => void; templates: Template[]; rate: Rate | undefined; skipped: number }) {
  const t = useTranslations('mktA.journey');
  const f = useFormat();
  const set = (k: string, v: unknown) => onChange({ ...step, settings: { ...step.settings, [k]: v } });
  const targets = [{ value: '__end', label: t('end') }, ...steps.filter((s) => s.id !== step.id).map((s) => ({ value: s.id, label: `${s.id} · ${t(`chip.${STEP_CHIP[s.type]}`)}` }))];
  const target = (key: 'next' | 'yes' | 'no' | 'timeoutNext', label: string) => (
    <Field label={label}>{(fid) => <Select id={fid} value={step[key] ?? '__end'} searchable={false} onValueChange={(v) => onChange({ ...step, [key]: v === '__end' ? null : v })} options={targets} />}</Field>
  );
  const template = step.settings.template as { name?: string; language?: string; params?: string[] } | undefined;
  const tpl = templates.find((x) => x.name === template?.name && x.language === (template?.language ?? 'en')) ?? templates.find((x) => x.name === template?.name);
  const bodyText = tpl?.components.find((c) => c.type === 'BODY')?.text ?? '';
  const blanks = [...new Set([...bodyText.matchAll(/\{\{(\d+)\}\}/g)].map((m) => Number(m[1])))].sort((a, b) => a - b);
  const buttons = tpl?.components.find((c) => c.type === 'BUTTONS')?.buttons ?? [];
  const money = rate ? f.money({ amountMinor: String(Math.round(rate.unitMinor)), currencyCode: rate.currencyCode }) : '—';
  const m = minutesLabel(step);

  return (
    <section className="flex flex-col gap-3 rounded-card bg-surface p-5 shadow-[0_0_0_1px_var(--k-ring)]">
      <PanelHead title={t('panel.stepTitle', { type: t(`chip.${STEP_CHIP[step.type]}`) })} right={t('panel.stepOf2', { n: index + 1, total })} />
      <Field label={t('panel.stepName')}>{(fid) => <Input id={fid} value={str(step, 'name')} onChange={(e) => set('name', e.target.value)} />}</Field>
      {step.type === 'send_whatsapp' && (
        <>
          <Field label={t('panel.approvedTemplate')}>{(fid) => (
            <Select id={fid} value={template?.name ? `${template.name}|${template.language ?? 'en'}` : undefined} placeholder={t('panel.pickTemplate')} onValueChange={(v) => { const [n, l] = v.split('|'); set('template', { name: n, language: l, params: [] }); }}
              options={templates.map((x) => ({ value: `${x.name}|${x.language}`, label: `${x.name} · ${x.language} · ${t(`tplStatus.${x.status}`)}` }))} />
          )}</Field>
          {tpl && <span className="flex flex-wrap gap-1.5"><Pill tone="neutral">{t(`category.${tpl.category}`)}</Pill><Pill tone={tpl.status === 'APPROVED' ? 'jade' : 'champagne'}>{t(`tplStatus.${tpl.status}`)}</Pill></span>}
          {tpl && <p className="m-0 text-[12px] text-champagne-text">{tpl.status === 'APPROVED' ? '' : t('panel.notApproved')}</p>}
          {bodyText && (
            <div className="rounded-[10px] bg-wa-wallpaper p-3">
              <div className="rounded-[8px] bg-surface px-3 py-2 text-[14px] leading-normal whitespace-pre-wrap text-ink">
                {bodyText}
                {buttons.map((b) => <div key={b.text} className="mt-1.5 border-t border-ring pt-1.5 text-center text-wa-link">{b.text}</div>)}
              </div>
            </div>
          )}
          {blanks.length > 0 && <span className={eyebrow + ' !font-semibold'}>{t('panel.fillBlanks')}</span>}
          {blanks.map((b) => (
            <div key={b} className="flex items-center gap-2 text-[14px]">
              <span className="w-10 font-mono text-[13px] text-slate">{`{{${b}}}`}</span>
              <Select aria-label={`{{${b}}}`} className="flex-1" value={template?.params?.[b - 1]} placeholder={t('panel.fillWith')} searchable={false} onValueChange={(v) => { const ps = [...(template?.params ?? [])]; ps[b - 1] = v; set('template', { ...template, params: ps }); }} options={MERGE.map((x) => ({ value: x.value, label: t(`merge.${x.key}`) }))} />
            </div>
          ))}
          {!template?.name && <Field label={t('panel.freeText')}>{(fid) => <Textarea id={fid} rows={3} value={str(step, 'text')} onChange={(e) => set('text', e.target.value)} />}</Field>}
          <TestSendButton payload={template?.name ? { channel: 'whatsapp', template: { name: template.name, language: template.language ?? 'en', params: blanks.map((b) => template.params?.[b - 1] ?? MERGE[0].value) } } : str(step, 'text').trim() ? { channel: 'whatsapp', text: str(step, 'text') } : null} />
        </>
      )}
      {step.type === 'send_sms' && (
        <>
          <Field label={t('panel.smsText')} hint={t('panel.mergeHint')}>{(fid) => <Textarea id={fid} rows={4} value={str(step, 'text')} onChange={(e) => set('text', e.target.value)} />}</Field>
          <TestSendButton payload={str(step, 'text').trim() ? { channel: 'sms', text: str(step, 'text') } : null} />
        </>
      )}
      {step.type === 'send_email' && (
        <>
          <Field label={t('panel.fromEmail')}>{(fid) => <Input id={fid} value={str(step, 'fromEmail')} onChange={(e) => set('fromEmail', e.target.value)} />}</Field>
          <Field label={t('panel.subject')}>{(fid) => <Input id={fid} value={str(step, 'subject')} onChange={(e) => set('subject', e.target.value)} />}</Field>
          <Field label={t('panel.html')} hint={t('panel.mergeHint')}>{(fid) => <Textarea id={fid} rows={5} value={str(step, 'html')} onChange={(e) => set('html', e.target.value)} />}</Field>
        </>
      )}
      {step.type === 'wait' && (
        <div className="flex gap-2">
          <Field label={t('panel.days')}>{(fid) => <Input id={fid} type="number" min={0} value={m.days} onChange={(e) => set('days', Number(e.target.value))} className="w-24" />}</Field>
          <Field label={t('panel.hours')}>{(fid) => <Input id={fid} type="number" min={0} value={m.hours} onChange={(e) => set('hours', Number(e.target.value))} className="w-24" />}</Field>
        </div>
      )}
      {step.type === 'wait_until_event' && (
        <>
          <Field label={t('entry.event')}>{(fid) => <Select id={fid} value={str(step, 'event') || undefined} placeholder={t('entry.pick')} searchable={false} onValueChange={(v) => set('event', v)} options={ENTRY_EVENTS.map((e) => ({ value: e, label: t(`event.${e}`) }))} />}</Field>
          <Field label={t('panel.timeoutHours')}>{(fid) => <Input id={fid} type="number" min={1} value={Math.round(Number(step.settings.timeoutMinutes ?? 0) / 60) || ''} onChange={(e) => set('timeoutMinutes', Number(e.target.value) * 60)} className="w-28" />}</Field>
          {target('timeoutNext', t('panel.onTimeout'))}
        </>
      )}
      {step.type === 'branch' && (
        <>
          <Field label={t('panel.condition')}>{(fid) => (
            <Select id={fid} value={step.condition?.kind ?? 'engagement'} searchable={false} onValueChange={(kind) => onChange({ ...step, condition: kind === 'engagement' ? { kind, event: 'email_opened' } : kind === 'score' ? { kind: 'score', min: 50 } : { kind: 'field', filter: {} } } as JourneyStep)}
              options={[{ value: 'engagement', label: t('panel.condEngagement') }, { value: 'score', label: t('panel.condScore') }]} />
          )}</Field>
          {step.condition?.kind === 'engagement' && <Field label={t('entry.event')}>{(fid) => <Select id={fid} value={step.condition && 'event' in step.condition ? step.condition.event : 'email_opened'} searchable={false} onValueChange={(event) => onChange({ ...step, condition: { kind: 'engagement', event: event as (typeof ENTRY_EVENTS)[number] } })} options={ENTRY_EVENTS.map((e) => ({ value: e, label: t(`event.${e}`) }))} />}</Field>}
          {step.condition?.kind === 'score' && <Field label={t('panel.minScore')}>{(fid) => <Input id={fid} type="number" value={step.condition && 'min' in step.condition ? step.condition.min : 0} onChange={(e) => onChange({ ...step, condition: { kind: 'score', min: Number(e.target.value) } })} className="w-24" />}</Field>}
          {target('yes', t('edge.yes'))}
          {target('no', t('edge.no'))}
        </>
      )}
      {step.type === 'notify_owner' && (
        <>
          <Field label={t('panel.notifyTitle')}>{(fid) => <Input id={fid} value={str(step, 'title')} onChange={(e) => set('title', e.target.value)} />}</Field>
          <Field label={t('panel.notifyBody')}>{(fid) => <Input id={fid} value={str(step, 'body')} onChange={(e) => set('body', e.target.value)} />}</Field>
        </>
      )}
      {step.type === 'update_field' && (
        <div className="flex gap-2">
          <Field label={t('panel.fieldName')}>{(fid) => <Input id={fid} value={str(step, 'field')} onChange={(e) => set('field', e.target.value)} />}</Field>
          <Field label={t('panel.fieldValue')}>{(fid) => <Input id={fid} value={str(step, 'value')} onChange={(e) => set('value', e.target.value)} />}</Field>
        </div>
      )}
      {step.type === 'add_to_list' && <Field label={t('panel.listId')}>{(fid) => <Input id={fid} value={str(step, 'listId')} onChange={(e) => set('listId', e.target.value)} />}</Field>}
      {step.type !== 'branch' && step.type !== 'wait_until_event' && target('next', t('panel.then'))}
      {(step.type === 'send_whatsapp' || step.type === 'send_sms') && (
        <div className="flex flex-col gap-0.5 border-t border-divider pt-3">
          <Row label={t('panel.costPer')} value={t('panel.costValue', { money, kind: step.type === 'send_whatsapp' ? t('panel.rateWhatsapp') : t('panel.rateSms') })} />
          <Row label={t('panel.skippedNoOptin')} value={t('stats.thisWeek', { n: f.number(skipped) })} />
        </div>
      )}
      <button type="button" className={cn(relBtn, '!h-8 self-start !text-[13px]')} onClick={onRemove}>{t('panel.remove')}</button>
    </section>
  );
}

