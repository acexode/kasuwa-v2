'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { ArrowDownIcon, ArrowUpIcon, Breadcrumb, Button, Card, ChevronDownIcon, DropdownMenu, Field, Input, NeutralIcon, Select, Skeleton, cn } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { useFormat } from '@/lib/preferences';
import { useServiceAction, useServiceQuery } from '@/features/service/hooks';
import { Eyebrow, PageHead, ViewTabs } from '@/features/service/ui';
import { BreadcrumbSlot } from '@/shell/page-chrome';

type Survey = { id: string; name: string; kind: 'csat' | 'nps'; channel: string; isActive: boolean };
type Results = {
  summary: { responses: number; average?: number | null; satisfiedPct?: number | null; nps?: number | null; promoters?: number; passives?: number; detractors?: number };
  responseRate: number | null; trend: { date: string; responses: number; average: number }[]; comments: { score: number; comment: string; createdAt: string }[];
};

const signed = (n: number) => (n > 0 ? `+${n}` : String(n));
const pct = (n: number, total: number) => (total ? Math.round((n / total) * 100) : 0);

/** NPS split: detractors, passives, promoters as one proportional bar with its legend. */
function NpsSplit({ r }: { r: Results }) {
  const t = useTranslations('surveys');
  const d = r.summary.detractors ?? 0, p = r.summary.passives ?? 0, g = r.summary.promoters ?? 0;
  const total = d + p + g;
  return (
    <Card className="flex flex-col gap-3">
      <div className="flex items-baseline gap-2"><Eyebrow>{t('npsQuestion')}</Eyebrow><span className="ml-auto text-[12.5px] text-slate">{t('npsFormula')}</span></div>
      <div className="flex h-2 overflow-hidden rounded-[4px]" role="img" aria-label={t('npsSplit', { d: pct(d, total), p: pct(p, total), g: pct(g, total) })}>
        <span style={{ width: `${pct(d, total)}%` }} className="bg-status-critical" />
        <span style={{ width: `${pct(p, total)}%` }} className="bg-text-disabled" />
        <span style={{ width: `${pct(g, total)}%` }} className="bg-jade" />
      </div>
      <div className="flex gap-6 text-[13px] text-slate-strong">
        <span><span className="font-semibold tabular-nums text-ink">{pct(d, total)}%</span> {t('detractors')} · <span className="tabular-nums">{d}</span></span>
        <span><span className="font-semibold tabular-nums text-ink">{pct(p, total)}%</span> {t('passives')} · <span className="tabular-nums">{p}</span></span>
        <span><span className="font-semibold tabular-nums text-ink">{pct(g, total)}%</span> {t('promoters')} · <span className="tabular-nums">{g}</span></span>
      </div>
    </Card>
  );
}

function Tile({ label, value, sub, suffix }: { label: string; value: string; sub?: string; suffix?: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-1 border-l border-divider px-5 py-4 first:border-l-0">
      <Eyebrow>{label}</Eyebrow>
      <span className="flex items-baseline gap-1.5 text-[34px] font-semibold leading-none tracking-[-0.03em] tabular-nums">{value}{suffix && <span className="text-[16px] font-normal tracking-normal text-slate">{suffix}</span>}</span>
      {sub && <span className="text-[13px] text-slate-strong">{sub}</span>}
    </div>
  );
}

const bucket = (score: number, nps: boolean) => (nps ? (score >= 9 ? 'promoters' : score >= 7 ? 'passives' : 'detractors') : score >= 4 ? 'promoters' : score === 3 ? 'passives' : 'detractors') as 'promoters' | 'passives' | 'detractors';

function Comments({ r, nps }: { r: Results; nps: boolean }) {
  const t = useTranslations('surveys');
  const f = useFormat();
  const [pill, setPill] = useState<'all' | 'detractors' | 'passives' | 'promoters'>('all');
  const count = (k: typeof pill) => (k === 'all' ? r.comments.length : r.comments.filter((c) => bucket(c.score, nps) === k).length);
  const rows = r.comments.filter((c) => pill === 'all' || bucket(c.score, nps) === pill);
  return (
    <section className="flex flex-col gap-1 rounded-[16px] p-5 shadow-[inset_0_0_0_1px_var(--k-ring)]">
      <div className="flex items-center gap-3 pb-2">
        <Eyebrow>{t('whatCustomersSaid')}</Eyebrow>
        <span className="flex-1" />
        <div role="tablist" aria-label={t('whatCustomersSaid')} className="inline-flex gap-0.5 rounded-[9px] bg-seg-track p-0.5">
          {(['all', 'detractors', 'passives', 'promoters'] as const).map((k) => (
            <button key={k} role="tab" aria-selected={pill === k} type="button" onClick={() => setPill(k)} className={cn('inline-flex h-7 items-center gap-1.5 rounded-[7px] px-3 text-[13px]', pill === k ? 'bg-surface font-semibold text-ink shadow-[0_1px_2px_rgb(16_24_40/0.08),0_0_0_1px_rgb(16_24_40/0.04)]' : 'font-medium text-slate-strong')}>
              {t(`pill.${k}`)}<span className="font-normal tabular-nums text-slate">{count(k)}</span>
            </button>
          ))}
        </div>
      </div>
      {rows.length === 0 ? <p className="m-0 py-3 text-[13px] text-slate">{t('noComments')}</p> : rows.slice(0, 50).map((c, i) => {
        const k = bucket(c.score, nps);
        const Ic = k === 'promoters' ? ArrowUpIcon : k === 'detractors' ? ArrowDownIcon : NeutralIcon;
        return (
          <article key={i} className="flex items-start gap-3 border-b border-divider py-3 last:border-b-0">
            <span className={cn('mt-0.5 flex size-[22px] flex-none items-center justify-center rounded-full shadow-[inset_0_0_0_1.5px_currentColor]', k === 'promoters' ? 'text-jade-text' : k === 'detractors' ? 'text-status-critical-text' : 'text-slate')}><Ic size={12} aria-hidden /></span>
            <span className="inline-flex h-[22px] min-w-6 flex-none items-center justify-center rounded-[4px] bg-surface px-1 font-mono text-[12px] tabular-nums shadow-[inset_0_0_0_1px_var(--k-ring-control)]">{c.score}</span>
            <div className="flex min-w-0 flex-col gap-1"><p className="m-0 text-[14px] leading-[1.5]">{c.comment}</p><span className="text-[12.5px] text-slate">{f.relative(c.createdAt)}</span></div>
          </article>
        );
      })}
    </section>
  );
}

function ResultsView({ survey, tab }: { survey: Survey; tab: 'results' | 'responses' }) {
  const t = useTranslations('surveys');
  const q = useServiceQuery<Results>(`/surveys/${survey.id}/results`);
  const r = q.data;
  if (!r) return <Skeleton className="h-40" />;
  const s = r.summary;
  const nps = survey.kind === 'nps';
  const headline: [string, string, string | undefined, string | undefined] = nps
    ? [t('nps'), s.nps === null || s.nps === undefined ? '–' : signed(s.nps), undefined, undefined]
    : [t('csat'), s.average === null || s.average === undefined ? '–' : String(s.average), s.satisfiedPct === null || s.satisfiedPct === undefined ? undefined : t('satisfied', { pct: s.satisfiedPct }), '/ 5'];
  return (
    <div className="flex flex-col gap-4 px-6 py-4">
      {tab === 'results' && (
        <>
          <div className="grid grid-cols-3 overflow-hidden rounded-[16px] shadow-[inset_0_0_0_1px_var(--k-ring)]">
            <Tile label={headline[0]} value={headline[1]} sub={headline[2]} suffix={headline[3]} />
            <Tile label={t('responses')} value={s.responses.toLocaleString()} sub={r.responseRate === null ? undefined : t('rateOfSolved', { pct: r.responseRate })} />
            <Tile label={t('withComments')} value={r.comments.length.toLocaleString()} sub={s.responses ? t('leftComment', { pct: pct(r.comments.length, s.responses) }) : undefined} />
          </div>
          {nps && <NpsSplit r={r} />}
        </>
      )}
      <Comments r={r} nps={nps} />
    </div>
  );
}

export function SurveysPage() {
  const t = useTranslations('surveys');
  const q = useServiceQuery<Survey[]>('/surveys');
  const [sel, setSel] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [kind, setKind] = useState('csat');
  const [channel, setChannel] = useState('email');
  const [adding, setAdding] = useState(false);
  const create = useServiceAction(() => api.post('/surveys', { name, kind, channel }), { onDone: () => { setName(''); setAdding(false); } });
  const toggle = useServiceAction((s: Survey) => api.patch(`/surveys/${s.id}`, { isActive: !s.isActive }));
  const surveys = q.data ?? [];
  const current = surveys.find((s) => s.id === sel) ?? surveys[0];
  const [tab, setTab] = useState<'results' | 'responses'>('results');
  return (
    <div className="flex h-full min-h-0 flex-col">
      <BreadcrumbSlot><Breadcrumb navLabel={t('title')} items={[{ label: t('service') }, { label: t('title') }, { label: current?.name ?? '' }]} /></BreadcrumbSlot>
      <header className="flex flex-col px-6 pt-5">
        <div className="flex flex-col gap-1">
          <Eyebrow>{t('eyebrow')}</Eyebrow>
          <PageHead title={current?.name ?? t('title')}>
            {surveys.length > 1 && (
              <DropdownMenu
                trigger={<Button variant="secondary">{t("switchSurvey")}<ChevronDownIcon size={14} aria-hidden /></Button>}
                items={surveys.map((x) => ({ label: x.name, onSelect: () => setSel(x.id) }))}
              />
            )}
            {current && <Button variant="secondary" onClick={() => toggle.mutate(current)}>{current.isActive ? t('disable') : t('enable')}</Button>}
            <Button variant="primary" onClick={() => setAdding((v) => !v)}>{t('newSurvey')}</Button>
          </PageHead>
        </div>
      </header>
      <div className="flex items-end gap-4 border-b border-divider px-6">
        {q.isLoading ? <Skeleton className="my-2 h-6 w-64" /> : <ViewTabs label={t('title')} value={tab} onChange={(v) => setTab(v as typeof tab)} tabs={[{ id: 'results', label: t('tabResults') }, { id: 'responses', label: t('tabResponses') }]} />}
      </div>
      {adding && (
        <Card className="mx-6 mt-3 flex flex-col gap-2">
          <Field label={t('name')}>{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label={t('kindLabel')}>{(id) => <Select id={id} value={kind} onValueChange={setKind} options={['csat', 'nps'].map((k) => ({ value: k, label: t(`kind.${k}`) }))} />}</Field>
            <Field label={t('channelLabel')}>{(id) => <Select id={id} value={channel} onValueChange={setChannel} options={['email', 'whatsapp', 'sms'].map((k) => ({ value: k, label: t(`channel.${k}`) }))} />}</Field>
          </div>
          <div><Button variant="primary" disabled={!name.trim()} onClick={() => create.mutate(undefined)}>{t('create')}</Button></div>
        </Card>
      )}
      <div className="min-h-0 flex-1 overflow-auto">{current && <ResultsView key={current.id} survey={current} tab={tab} />}</div>
    </div>
  );
}
