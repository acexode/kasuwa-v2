'use client';

import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { Button, ChevronDownIcon, DropdownMenu, EditIcon, Field, Input, PauseIcon, Select, Sheet, Skeleton, SparklesIcon, Switch, SurveysIcon, Textarea, cn } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { useFormat } from '@/lib/preferences';
import { Crumbs, InsightCard, Meter, Pill, RelayHeader, RelayPage, Seg, StatCards, relChip, relRowBtn, monoCls, type PillTone } from '@/features/relay/relay-ui';
import { useServiceAction, useServiceQuery } from '@/features/service/hooks';
import { notify } from '@/shell/notify';

type Survey = { id: string; name: string; kind: 'csat' | 'nps'; channel: string; question?: string; sendOnSolve?: boolean; isActive: boolean };
type Comment = { id: string; score: number; comment: string; ticketId: string | null; ticketNumber: number | null; channel: string | null; person: string | null; createdAt: string; theme: string | null };
export type Results = {
  summary: { responses: number; average?: number | null; satisfiedPct?: number | null; nps?: number | null; promoters?: number; passives?: number; detractors?: number };
  distribution: Record<string, number>;
  csat: { total: number; satisfied: number; neutral: number; unsatisfied: number; satisfiedPct: number | null; average: number | null; median: number | null; deltaPoints: number | null };
  window: { sent: number; responded: number };
  byQueue: { queueId: string; name: string; responses: number; satisfiedPct: number }[];
  comments: Comment[];
  commentCount: number;
  themes: { generatedAt: string; commentCount: number; provider: string | null; stale: boolean; items: { name: string; summary: string; count: number }[] } | null;
  aiAvailable: boolean;
};

type Range = '7' | '30' | '90';
type Band = 'all' | 'low' | 'mid' | 'high';
const signed = (n: number) => (n > 0 ? `+${n}` : String(n));

/** Satisfied 4-5, neutral 3, unsatisfied 1-2 for CSAT; detractor 0-6, passive 7-8, promoter 9-10 for NPS. */
export const bandOf = (score: number, nps: boolean): Exclude<Band, 'all'> => (nps ? (score >= 9 ? 'high' : score >= 7 ? 'mid' : 'low') : score >= 4 ? 'high' : score === 3 ? 'mid' : 'low');
const bandTone = (b: Exclude<Band, 'all'>): PillTone => (b === 'high' ? 'jade' : b === 'low' ? 'critical' : 'neutral');
/** Queue satisfaction colour: jade from 70%, champagne from 50%, critical below. */
export const queueTone = (pct: number): string => (pct >= 70 ? 'bg-jade' : pct >= 50 ? 'bg-champagne' : 'bg-status-critical');
const STAR_TONE: Record<number, string> = { 5: 'bg-div-7', 4: 'bg-div-5', 3: 'bg-ring-control', 2: 'bg-div-3', 1: 'bg-div-1' };

function SurveySheet({ survey, open, onOpenChange, onSaved }: { survey: Survey | null; open: boolean; onOpenChange: (o: boolean) => void; onSaved: (id?: string) => void }) {
  const t = useTranslations('surveys');
  const [name, setName] = useState('');
  const [kind, setKind] = useState('csat');
  const [channel, setChannel] = useState('email');
  const [question, setQuestion] = useState('');
  const [onSolve, setOnSolve] = useState(true);
  useEffect(() => {
    if (!open) return;
    setName(survey?.name ?? ''); setKind(survey?.kind ?? 'csat'); setChannel(survey?.channel ?? 'email'); setQuestion(survey?.question ?? ''); setOnSolve(survey?.sendOnSolve ?? true);
  }, [open, survey]);
  const save = useServiceAction(
    () => (survey
      ? api.patch<{ data: Survey }>(`/surveys/${survey.id}`, { name, channel, question: question || undefined, sendOnSolve: onSolve })
      : api.post<{ data: Survey }>('/surveys', { name, kind, channel, question: question || undefined, sendOnSolve: onSolve })),
    { onDone: (r) => { onOpenChange(false); onSaved(r.data.id); } },
  );
  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title={survey ? t('editSurvey') : t('newSurvey')}
      subtitle={survey ? survey.name : t('newSubtitle')}
      footer={
        <div className="flex justify-end gap-2">
          <button type="button" className={relRowBtn} onClick={() => onOpenChange(false)}>{t('cancel')}</button>
          <Button variant="primary" disabled={!name.trim() || save.isPending} onClick={() => save.mutate(undefined)}>{survey ? t('save') : t('create')}</Button>
        </div>
      }
    >
      <div className="flex flex-col gap-4 p-6">
        <Field label={t('name')}>{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
        {!survey && <Field label={t('kindLabel')}>{(id) => <Select id={id} value={kind} onValueChange={setKind} options={['csat', 'nps'].map((k) => ({ value: k, label: t(`kind.${k}`) }))} />}</Field>}
        <Field label={t('channelLabel')}>{(id) => <Select id={id} value={channel} onValueChange={setChannel} options={['email', 'whatsapp', 'sms'].map((k) => ({ value: k, label: t(`channel.${k}`) }))} />}</Field>
        <Field label={t('question')}>{(id) => <Textarea id={id} rows={3} value={question} onChange={(e) => setQuestion(e.target.value)} />}</Field>
        <Switch checked={onSolve} onCheckedChange={setOnSolve} label={t('sendOnSolve')} />
      </div>
    </Sheet>
  );
}

function Rated({ r }: { r: Results }) {
  const t = useTranslations('surveys');
  const total = r.csat.total;
  const max = Math.max(1, ...[1, 2, 3, 4, 5].map((n) => r.distribution[n] ?? 0));
  return (
    <InsightCard title={t('rated.title')}>
      {[5, 4, 3, 2, 1].map((n) => {
        const c = r.distribution[n] ?? 0;
        return (
          <div key={n} className="grid h-8 grid-cols-[32px_minmax(0,1fr)_40px_48px] items-center gap-3 text-[13px]">
            <span className="font-semibold tabular-nums">{n} ★</span>
            <Meter pct={(c / max) * 100} tone={STAR_TONE[n]!} height={12} />
            <span className="text-right font-semibold tabular-nums">{c}</span>
            <span className="text-right text-slate tabular-nums">{total ? Math.round((c / total) * 100) : 0}%</span>
          </div>
        );
      })}
      <span className="text-[12px] text-slate">{t('rated.note')}</span>
    </InsightCard>
  );
}

function ByQueue({ r }: { r: Results }) {
  const t = useTranslations('surveys');
  return (
    <InsightCard title={t('byQueue.title')}>
      {r.byQueue.length === 0 ? <p className="m-0 text-md text-slate">{t('byQueue.empty')}</p> : r.byQueue.map((q) => (
        <div key={q.queueId} className="grid h-9 grid-cols-[minmax(0,1fr)_72px_120px] items-center gap-3 border-b border-divider text-md">
          <span className="truncate">{q.name}</span>
          <span className="text-right text-[13px] text-slate tabular-nums">{t('byQueue.resp', { count: q.responses })}</span>
          <span className="flex items-center gap-2"><Meter pct={q.satisfiedPct} tone={queueTone(q.satisfiedPct)} /><span className="w-10 text-right font-semibold tabular-nums">{q.satisfiedPct}%</span></span>
        </div>
      ))}
    </InsightCard>
  );
}

function NpsSplit({ r }: { r: Results }) {
  const t = useTranslations('surveys');
  const d = r.summary.detractors ?? 0, p = r.summary.passives ?? 0, g = r.summary.promoters ?? 0;
  const total = d + p + g;
  const pct = (n: number) => (total ? Math.round((n / total) * 100) : 0);
  return (
    <InsightCard title={t('npsQuestion')} aside={t('npsFormula')}>
      <div className="flex h-2 overflow-hidden rounded-[4px]" role="img" aria-label={t('npsSplit', { d: pct(d), p: pct(p), g: pct(g) })}>
        <span style={{ width: `${pct(d)}%` }} className="bg-status-critical" /><span style={{ width: `${pct(p)}%` }} className="bg-text-disabled" /><span style={{ width: `${pct(g)}%` }} className="bg-jade" />
      </div>
      <div className="flex gap-6 text-[13px] text-slate-strong">
        <span><span className="font-semibold text-ink tabular-nums">{pct(d)}%</span> {t('detractors')} · <span className="tabular-nums">{d}</span></span>
        <span><span className="font-semibold text-ink tabular-nums">{pct(p)}%</span> {t('passives')} · <span className="tabular-nums">{p}</span></span>
        <span><span className="font-semibold text-ink tabular-nums">{pct(g)}%</span> {t('promoters')} · <span className="tabular-nums">{g}</span></span>
      </div>
    </InsightCard>
  );
}

const SHOWN = 5;

function Comments({ r, nps }: { r: Results; nps: boolean }) {
  const t = useTranslations('surveys');
  const locale = useLocale();
  const f = useFormat();
  const { tenant } = useParams<{ tenant: string }>();
  const [band, setBand] = useState<Band>('all');
  const [all, setAll] = useState(false);
  const count = (b: Band) => (b === 'all' ? r.comments.length : r.comments.filter((c) => bandOf(c.score, nps) === b).length);
  const rows = r.comments.filter((c) => band === 'all' || bandOf(c.score, nps) === band);
  const shown = all ? rows : rows.slice(0, SHOWN);
  const when = (iso: string) => {
    const d = new Date(iso), n = new Date();
    const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const diff = Math.round((day(n) - day(d)) / 86_400_000);
    return diff <= 0 ? f.time(iso) : diff === 1 ? t('yesterday') : d.toLocaleDateString(locale === 'en' ? 'en-GB' : locale, { day: 'numeric', month: 'short' });
  };
  const channelName = (c: string | null) => (c ? (({ whatsapp: 'WhatsApp', sms: 'SMS', email: 'Email', voice: 'Voice', phone: 'Voice', web: 'Web form', webchat: 'Web form', ussd: 'USSD', portal: 'Portal' }) as Record<string, string>)[c.toLowerCase()] ?? c : null);
  const labels: Record<Band, string> = nps
    ? { all: t('pill.all'), low: t('pill.detractors'), mid: t('pill.passives'), high: t('pill.promoters') }
    : { all: t('pill.all'), low: t('pill.unsatisfied'), mid: t('pill.neutral'), high: t('pill.satisfied') };
  return (
    <section className="flex min-w-0 flex-col rounded-card bg-surface p-5 shadow-[0_0_0_1px_var(--k-ring)]">
      <div className="flex items-center gap-3">
        <h2 className="m-0 flex-1 text-lg font-semibold">{t('comments')}</h2>
        <Seg label={t('comments')} value={band} onChange={(v) => { setBand(v); setAll(false); }} options={(['all', 'low', 'mid', 'high'] as Band[]).map((b) => ({ value: b, label: `${labels[b]} ${count(b)}` }))} />
      </div>
      {rows.length === 0 ? <p className="m-0 py-4 text-md text-slate">{t('noComments')}</p> : shown.map((c) => {
        const b = bandOf(c.score, nps);
        const parts: ReactNode[] = [c.person, c.ticketId && c.ticketNumber !== null ? <Link key="tk" href={`/${tenant}/service/${c.ticketId}`} className={cn(monoCls, 'text-jade-link no-underline hover:underline')}>TK-{c.ticketNumber}</Link> : null, channelName(c.channel), when(c.createdAt)].filter(Boolean);
        return (
          <article key={c.id} className="grid grid-cols-[56px_minmax(0,1fr)_140px] items-start gap-4 border-b border-divider py-4">
            <Pill tone={bandTone(b)}>{nps ? c.score : `${c.score} ★`}</Pill>
            <span className="flex min-w-0 flex-col gap-1">
              <span className="text-md leading-[1.5]">{c.comment}</span>
              <span className="text-[13px] text-slate">{parts.map((p, i) => <span key={i}>{i > 0 && ' · '}{p}</span>)}</span>
            </span>
            <span className="justify-self-end">{c.theme && <Pill tone="neutral" className="h-6 rounded-[3px] font-medium">{c.theme}</Pill>}</span>
          </article>
        );
      })}
      {!all && rows.length > SHOWN && <button type="button" onClick={() => setAll(true)} className="self-center pt-2 text-[13px] font-semibold text-jade-link">{t('showMore', { count: rows.length - SHOWN })}</button>}
    </section>
  );
}

function Themes({ survey, r, days }: { survey: Survey; r: Results; days: Range }) {
  const t = useTranslations('surveys');
  const group = useServiceAction(() => api.post<{ data: { status: string } }>(`/surveys/${survey.id}/themes`, { days: Number(days) }), {
    onDone: (res) => { if (res.data.status === 'not_configured') notify.error(t('themes.notConfigured')); else if (res.data.status === 'failed') notify.error(t('themes.failed')); },
  });
  const th = r.themes;
  return (
    <InsightCard icon={<SparklesIcon size={16} strokeWidth={2} aria-hidden />} title={t('themes.title')}>
      {th && th.items.map((x) => (
        <div key={x.name} className="flex flex-col gap-1 border-b border-divider py-2">
          <span className="flex justify-between text-md font-semibold">{x.name}<span className="font-medium text-slate tabular-nums">{t('themes.comments', { count: x.count })}</span></span>
          {x.summary && <span className="text-[13px] text-slate-strong">{x.summary}</span>}
        </div>
      ))}
      {th ? <span className="text-[12px] text-slate">{t('themes.grouped', { count: th.commentCount })}</span> : r.commentCount === 0 ? <p className="m-0 text-md text-slate">{t('themes.none')}</p> : !r.aiAvailable ? <p className="m-0 text-md text-slate">{t('themes.notConfigured')}</p> : <p className="m-0 text-md text-slate">{t('themes.notYet')}</p>}
      {r.aiAvailable && r.commentCount > 0 && (!th || th.stale) && (
        <button type="button" disabled={group.isPending} onClick={() => group.mutate(undefined)} className="self-start text-[13px] font-semibold text-jade-link disabled:opacity-50">{th ? t('themes.regroup') : t('themes.group')}</button>
      )}
    </InsightCard>
  );
}

function ResultsView({ survey, days }: { survey: Survey; days: Range }) {
  const t = useTranslations('surveys');
  const f = useFormat();
  const q = useServiceQuery<Results>(`/surveys/${survey.id}/results?days=${days}`, days);
  const r = q.data;
  if (!r) return <Skeleton className="h-40 w-full" />;
  const nps = survey.kind === 'nps';
  const c = r.csat;
  const sentPct = r.window.sent ? Math.min(100, Math.round((r.window.responded / r.window.sent) * 100)) : null;
  const delta = c.deltaPoints;
  const items = nps
    ? [
        { key: 'nps', label: t('nps'), value: r.summary.nps === null || r.summary.nps === undefined ? '–' : signed(r.summary.nps), sub: t('npsFormula') },
        { key: 'responses', label: t('responses'), value: f.number(r.summary.responses), sub: sentPct === null ? t('noneSent') : t('ofSent', { pct: sentPct, count: r.window.sent }) },
        { key: 'comments', label: t('withComments'), value: f.number(r.commentCount), sub: r.summary.responses ? t('ofResponses', { pct: Math.round((r.commentCount / r.summary.responses) * 100) }) : '' },
      ]
    : [
        { key: 'csat', label: t('csat'), value: c.satisfiedPct === null ? '–' : `${c.satisfiedPct}%`, sub: c.total ? [t('ratedFourFive', { satisfied: c.satisfied, total: c.total }), delta ? t(delta > 0 ? 'up' : 'down', { points: Math.abs(delta) }) : null].filter(Boolean).join(' · ') : t('noResponses') },
        { key: 'average', label: t('averageShort'), value: c.average === null ? '–' : `${f.number(c.average, { maximumFractionDigits: 2 })} / 5`, sub: c.median === null ? '' : t('median', { value: c.median }) },
        { key: 'responses', label: t('responses'), value: f.number(c.total), sub: sentPct === null ? t('noneSent') : t('ofSent', { pct: sentPct, count: r.window.sent }) },
        { key: 'comments', label: t('withComment'), value: f.number(r.commentCount), sub: c.total ? t('ofResponses', { pct: Math.round((r.commentCount / c.total) * 100) }) : '' },
      ];
  return (
    <>
      <StatCards items={items} />
      <div className="grid grid-cols-[minmax(0,1fr)_380px] items-start gap-5 max-xl:grid-cols-1">
        <div className="flex min-w-0 flex-col gap-5">
          {nps ? <NpsSplit r={r} /> : <div className="grid grid-cols-2 gap-5 max-md:grid-cols-1"><Rated r={r} /><ByQueue r={r} /></div>}
          <Comments r={r} nps={nps} />
        </div>
        <Themes survey={survey} r={r} days={days} />
      </div>
    </>
  );
}

export function SurveysPage() {
  const t = useTranslations('surveys');
  const q = useServiceQuery<Survey[]>('/surveys');
  const [sel, setSel] = useState<string | null>(null);
  const [days, setDays] = useState<Range>('30');
  const [sheet, setSheet] = useState<'edit' | 'new' | null>(null);
  const toggle = useServiceAction((s: Survey) => api.patch(`/surveys/${s.id}`, { isActive: !s.isActive }));
  const surveys = q.data ?? [];
  const current = surveys.find((s) => s.id === sel) ?? surveys[0];
  const scale = current?.kind === 'nps' ? t('scaleNps') : t('scaleCsat');
  const sent = current ? (current.sendOnSolve === false ? t('sentManually', { channel: t(`channel.${current.channel}`) }) : t('sentOnSolve', { channel: t(`channel.${current.channel}`) })) : '';

  return (
    <RelayPage>
      <Crumbs items={[t('service'), t('nav')]} />
      <RelayHeader
        title={current?.name ?? t('title')}
        count={current ? <Pill tone={current.isActive ? 'jade' : 'neutral'}>{current.isActive ? t('live') : t('paused')}</Pill> : undefined}
        subtitle={current ? `${sent} · ${scale}` : undefined}
        actions={
          <>
            <DropdownMenu
              trigger={<button type="button" className={relChip}><SurveysIcon size={14} strokeWidth={2} aria-hidden />{t('switchSurvey')}<ChevronDownIcon size={12} aria-hidden /></button>}
              items={[...surveys.map((x) => ({ label: x.name, onSelect: () => setSel(x.id) })), { label: t('newSurvey'), onSelect: () => setSheet('new') }]}
            />
            <Seg<Range> label={t('range')} value={days} onChange={setDays} options={[{ value: '7', label: t('days7') }, { value: '30', label: t('days30') }, { value: '90', label: t('quarter') }]} />
            {current && <button type="button" className={relRowBtn} disabled={toggle.isPending} onClick={() => toggle.mutate(current)}><PauseIcon size={16} strokeWidth={2} aria-hidden />{current.isActive ? t('disable') : t('enable')}</button>}
            {current && <button type="button" className={relRowBtn} onClick={() => setSheet('edit')}><EditIcon size={16} strokeWidth={2} aria-hidden />{t('editSurvey')}</button>}
          </>
        }
      />
      {q.isLoading ? <Skeleton className="h-40 w-full" /> : current ? <ResultsView key={current.id} survey={current} days={days} /> : (
        <div className="flex flex-col items-start gap-3 rounded-card bg-surface p-6 shadow-[0_0_0_1px_var(--k-ring)]"><p className="m-0 text-md text-slate">{t('empty')}</p><Button variant="primary" onClick={() => setSheet('new')}>{t('newSurvey')}</Button></div>
      )}
      <SurveySheet survey={sheet === 'edit' ? (current ?? null) : null} open={sheet !== null} onOpenChange={(o) => { if (!o) setSheet(null); }} onSaved={(id) => { if (sheet === 'new' && id) setSel(id); }} />
    </RelayPage>
  );
}
