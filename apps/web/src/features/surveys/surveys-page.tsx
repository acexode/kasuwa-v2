'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, Card, Field, Input, Select, Skeleton, Tag } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { useServiceAction, useServiceQuery } from '@/features/service/hooks';
import { BreadcrumbSlot } from '@/shell/page-chrome';

type Survey = { id: string; name: string; kind: 'csat' | 'nps'; channel: string; isActive: boolean };
type Results = {
  summary: { responses: number; average?: number | null; satisfiedPct?: number | null; nps?: number | null; promoters?: number; passives?: number; detractors?: number };
  responseRate: number | null; trend: { date: string; responses: number; average: number }[]; comments: { score: number; comment: string; createdAt: string }[];
};

function ResultsCard({ survey }: { survey: Survey }) {
  const t = useTranslations('surveys');
  const q = useServiceQuery<Results>(`/surveys/${survey.id}/results`);
  const r = q.data;
  if (!r) return <Skeleton className="h-16" />;
  const headline = survey.kind === 'nps' ? [t('nps'), r.summary.nps ?? '–'] : [t('csat'), r.summary.satisfiedPct === null || r.summary.satisfiedPct === undefined ? '–' : `${r.summary.satisfiedPct}%`];
  const stats: [string, string | number][] = [
    [String(headline[0]), headline[1] as string | number], [t('responses'), r.summary.responses], [t('responseRate'), r.responseRate === null ? '–' : `${r.responseRate}%`],
    ...(survey.kind === 'csat' ? [[t('average'), r.summary.average ?? '–'] as [string, string | number]] : [[t('promoters'), r.summary.promoters ?? 0], [t('detractors'), r.summary.detractors ?? 0]] as [string, string | number][]),
  ];
  return (
    <div className="flex flex-col gap-2">
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {stats.map(([k, v]) => <div key={k} className="rounded border border-border p-2"><dt className="text-xs text-fg-muted">{k}</dt><dd className="text-md font-semibold">{v}</dd></div>)}
      </dl>
      {r.comments.length > 0 && (
        <ul className="flex flex-col gap-1 text-sm">
          {r.comments.slice(0, 5).map((c, i) => <li key={i}><Tag>{c.score}</Tag> {c.comment}</li>)}
        </ul>
      )}
    </div>
  );
}

export function SurveysPage() {
  const t = useTranslations('surveys');
  const q = useServiceQuery<Survey[]>('/surveys');
  const [name, setName] = useState('');
  const [kind, setKind] = useState('csat');
  const [channel, setChannel] = useState('email');
  const create = useServiceAction(() => api.post('/surveys', { name, kind, channel }), { onDone: () => setName('') });
  const toggle = useServiceAction((s: Survey) => api.patch(`/surveys/${s.id}`, { isActive: !s.isActive }));
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4 p-6">
      <BreadcrumbSlot><span className="font-medium">{t('title')}</span></BreadcrumbSlot>
      <h1 className="text-xl font-semibold">{t('title')}</h1>
      {q.isLoading ? <Skeleton className="h-24" /> : q.data?.map((s) => (
        <Card key={s.id} className="flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <strong>{s.name}</strong><Tag>{t(`kind.${s.kind}`)}</Tag><Tag>{t(`channel.${s.channel}`)}</Tag>
            <Button className="ml-auto" size="sm" variant="ghost" onClick={() => toggle.mutate(s)}>{s.isActive ? t('disable') : t('enable')}</Button>
          </div>
          <ResultsCard survey={s} />
        </Card>
      ))}
      <Card className="flex flex-col gap-2">
        <h2 className="text-md font-semibold">{t('newSurvey')}</h2>
        <Field label={t('name')}>{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label={t('kindLabel')}>{(id) => <Select id={id} value={kind} onValueChange={setKind} options={['csat', 'nps'].map((k) => ({ value: k, label: t(`kind.${k}`) }))} />}</Field>
          <Field label={t('channelLabel')}>{(id) => <Select id={id} value={channel} onValueChange={setChannel} options={['email', 'whatsapp', 'sms'].map((k) => ({ value: k, label: t(`channel.${k}`) }))} />}</Field>
        </div>
        <div><Button variant="primary" disabled={!name.trim()} onClick={() => create.mutate(undefined)}>{t('create')}</Button></div>
      </Card>
    </div>
  );
}
