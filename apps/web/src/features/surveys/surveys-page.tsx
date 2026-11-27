'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, Card, Field, Input, Select, Skeleton, Stat, cn } from '@kasuwa/ui';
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

function ResultsView({ survey }: { survey: Survey }) {
  const t = useTranslations('surveys');
  const f = useFormat();
  const q = useServiceQuery<Results>(`/surveys/${survey.id}/results`);
  const r = q.data;
  if (!r) return <Skeleton className="h-40" />;
  const s = r.summary;
  const nps = survey.kind === 'nps';
  const headline: [string, string] = nps ? [t('nps'), s.nps === null || s.nps === undefined ? '–' : signed(s.nps)] : [t('csat'), s.average === null || s.average === undefined ? '–' : String(s.average)];
  const sub = nps ? undefined : s.satisfiedPct === null || s.satisfiedPct === undefined ? undefined : t('satisfied', { pct: s.satisfiedPct });
  return (
    <div className="flex flex-col gap-4 px-6 py-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label={headline[0]} value={headline[1]} delta={sub} />
        <Stat label={t('responses')} value={s.responses.toLocaleString()} delta={r.responseRate === null ? undefined : t('rateOfSolved', { pct: r.responseRate })} />
        <Stat label={t('withComments')} value={r.comments.length.toLocaleString()} delta={s.responses ? t('leftComment', { pct: pct(r.comments.length, s.responses) }) : undefined} />
      </div>
      {nps && <NpsSplit r={r} />}
      <section className="flex flex-col gap-1">
        <Eyebrow>{t('whatCustomersSaid')}</Eyebrow>
        {r.comments.length === 0 ? <p className="m-0 text-[13px] text-slate">{t('noComments')}</p> : r.comments.slice(0, 20).map((c, i) => (
          <article key={i} className="flex gap-3 border-b border-divider py-3">
            <span className={cn('flex size-8 flex-none items-center justify-center rounded-full text-[13px] font-semibold tabular-nums', c.score >= (nps ? 9 : 4) ? 'bg-jade-tint text-jade-text' : c.score <= (nps ? 6 : 2) ? 'bg-status-critical-tint text-status-critical-text' : 'bg-divider text-slate-strong')}>{c.score}</span>
            <div className="flex min-w-0 flex-col gap-1"><p className="m-0 text-[14px] leading-[1.5]">{c.comment}</p><span className="text-[12px] text-slate">{f.relative(c.createdAt)}</span></div>
          </article>
        ))}
      </section>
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
  return (
    <div className="flex h-full min-h-0 flex-col">
      <BreadcrumbSlot><span className="font-medium">{t('title')}</span></BreadcrumbSlot>
      <header className="flex flex-col px-6 pt-5">
        <PageHead title={current?.name ?? t('title')}>
          {current && <Button variant="secondary" onClick={() => toggle.mutate(current)}>{current.isActive ? t('disable') : t('enable')}</Button>}
          <Button variant="primary" onClick={() => setAdding((v) => !v)}>{t('newSurvey')}</Button>
        </PageHead>
      </header>
      <div className="flex items-end gap-4 border-b border-divider px-6">
        {q.isLoading ? <Skeleton className="my-2 h-6 w-64" /> : <ViewTabs label={t('title')} value={current?.id ?? ''} onChange={setSel} tabs={surveys.map((s) => ({ id: s.id, label: s.name }))} />}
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
      <div className="min-h-0 flex-1 overflow-auto">{current && <ResultsView key={current.id} survey={current} />}</div>
    </div>
  );
}
