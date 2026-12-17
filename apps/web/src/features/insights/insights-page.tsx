'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Breadcrumb, Button, Card, EmptyState, Field, Input, Select, Skeleton, Tabs, Tag } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import type { ItemResponse } from '@/lib/contracts';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';
import { BreadcrumbSlot, PageTitle } from '@/shell/page-chrome';
import { LoadError } from '@/shell/load-error';

type Reason = { feature: string; label: string; points: number; direction: 'positive' | 'negative' | 'neutral' };
type Scored = { recordId: string; score: number; grade: string; explanation: string | null; reasons: Reason[]; record: { id: string; name?: unknown } };
type Anomaly = { id: string; kind: string; severity: 'INFO' | 'WARN' | 'CRITICAL'; detectedAt: string; details: { title?: string } };
type Quality = { records: number; completeness: number; validity: number; score: number; weakestFields: { field: string; label: string; missingPct: number }[]; distribution: { good: number; fair: number; poor: number }; sampled: boolean };
type Ask = { translation: { interpretation: string; source: string; notes: string[] }; chart: { points: { key: string; label: string; value: number | null }[] } };

const GRADE_COLOR = { A: 'green', B: 'blue', C: 'amber', D: 'red' } as const;
const SEV = { INFO: 'gray', WARN: 'amber', CRITICAL: 'red' } as const;
const nameOf = (r: Scored['record']) => (typeof r.name === 'string' ? r.name : r.id.slice(0, 8));

function ScoresTab() {
  const t = useTranslations('insights');
  const [object, setObject] = useState('opportunity');
  const qc = useQueryClient();
  const key = qk(getTenant(), 'scoring', object);
  const top = useQuery({ queryKey: key, queryFn: async () => (await api.get<ItemResponse<Scored[]>>(`/scoring/${object}/top`, { query: { limit: 20 } })).data });
  const rescore = useMutation({ mutationFn: () => api.post(`/scoring/${object}/rescore`), onSuccess: () => { void qc.invalidateQueries({ queryKey: key }); notify.success(t('rescored')); }, onError: (e) => notify.error(e) });
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <div className="w-48"><Select aria-label={t('object')} value={object} onValueChange={setObject} options={['opportunity', 'lead', 'company'].map((o) => ({ value: o, label: t(`objects.${o}`) }))} /></div>
        <Button size="sm" variant="secondary" disabled={rescore.isPending} onClick={() => rescore.mutate()}>{t('rescore')}</Button>
      </div>
      {top.isPending ? <Skeleton className="h-32 w-full" /> : !top.data?.length ? <EmptyState title={t('noScores')} description={t('noScoresHint')} /> : (
        <ul className="flex flex-col gap-2">
          {top.data.map((s) => (
            <li key={s.recordId}>
              <Card className="p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium">{nameOf(s.record)}</span>
                  <span className="flex items-center gap-2"><Tag color={GRADE_COLOR[s.grade as keyof typeof GRADE_COLOR] ?? 'gray'}>{s.grade}</Tag><span className="tabular-nums">{s.score}</span></span>
                </div>
                {s.explanation && <p className="mt-1 text-sm text-fg-muted">{s.explanation}</p>}
                <ul className="mt-2 flex flex-wrap gap-1">{s.reasons.slice(0, 4).map((r) => <li key={r.feature}><Tag color={r.direction === 'positive' ? 'green' : r.direction === 'negative' ? 'red' : 'gray'}>{r.label}</Tag></li>)}</ul>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function AnomaliesTab() {
  const t = useTranslations('insights');
  const qc = useQueryClient();
  const key = qk(getTenant(), 'anomalies');
  const list = useQuery({ queryKey: key, queryFn: async () => (await api.get<ItemResponse<Anomaly[]>>('/anomalies')).data });
  const scan = useMutation({ mutationFn: async () => (await api.post<ItemResponse<{ raised: unknown[] }>>('/anomalies/scan')).data, onSuccess: (d) => { void qc.invalidateQueries({ queryKey: key }); notify.success(t('scanDone', { count: d.raised.length })); }, onError: (e) => notify.error(e) });
  const ack = useMutation({ mutationFn: (id: string) => api.post(`/anomalies/${id}/acknowledge`), onSuccess: () => qc.invalidateQueries({ queryKey: key }), onError: (e) => notify.error(e) });
  return (
    <div className="flex flex-col gap-3">
      <div><Button size="sm" variant="secondary" disabled={scan.isPending} onClick={() => scan.mutate()}>{t('scanNow')}</Button></div>
      {list.isPending ? <Skeleton className="h-24 w-full" /> : list.error ? <LoadError error={list.error} onRetry={() => void list.refetch()} /> : !list.data?.length ? <EmptyState title={t('noAnomalies')} /> : (
        <ul className="flex flex-col gap-2">{list.data.map((a) => (
          <li key={a.id}><Card className="flex items-center justify-between gap-2 p-3">
            <span className="flex items-center gap-2"><Tag color={SEV[a.severity]}>{t(`severity.${a.severity}`)}</Tag><span>{a.details.title ?? t(`kind.${a.kind}`)}</span></span>
            <Button size="sm" variant="ghost" onClick={() => ack.mutate(a.id)}>{t('acknowledge')}</Button>
          </Card></li>
        ))}</ul>
      )}
    </div>
  );
}

function QualityTab() {
  const t = useTranslations('insights');
  const [object, setObject] = useState('company');
  const q = useQuery({ queryKey: qk(getTenant(), 'quality', object), queryFn: async () => (await api.get<ItemResponse<Quality>>(`/data-quality/objects/${object}`)).data });
  const stale = useQuery({ queryKey: qk(getTenant(), 'stale', object), queryFn: async () => (await api.get<ItemResponse<{ count: number; records: { id: string; name: unknown; updatedAt: string }[] }>>(`/data-quality/stale/${object}`, { query: { days: 180, limit: 20 } })).data });
  return (
    <div className="flex flex-col gap-3">
      <div className="w-48"><Select aria-label={t('object')} value={object} onValueChange={setObject} options={['company', 'person', 'opportunity'].map((o) => ({ value: o, label: t(`objects.${o}`) }))} /></div>
      {q.isPending ? <Skeleton className="h-24 w-full" /> : q.data && (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            {(['score', 'completeness', 'validity'] as const).map((k) => <Card key={k} className="p-3"><div className="text-sm text-fg-muted">{t(`quality.${k}`)}</div><div className="text-2xl font-semibold tabular-nums">{q.data[k]}%</div></Card>)}
          </div>
          <p className="text-sm text-fg-muted">{t('qualityDistribution', { good: q.data.distribution.good, fair: q.data.distribution.fair, poor: q.data.distribution.poor })}</p>
          <h3 className="text-sm font-medium">{t('weakest')}</h3>
          <ul className="text-sm">{q.data.weakestFields.map((w) => <li key={w.field} className="flex justify-between border-b border-border py-1"><span>{w.label}</span><span className="tabular-nums text-fg-muted">{t('missingPct', { pct: w.missingPct })}</span></li>)}</ul>
        </>
      )}
      <h3 className="text-sm font-medium">{t('stale')}</h3>
      {stale.data?.records.length ? <ul className="text-sm">{stale.data.records.map((r) => <li key={r.id} className="flex justify-between border-b border-border py-1"><span>{typeof r.name === 'string' ? r.name : r.id.slice(0, 8)}</span><span className="text-fg-muted">{String(r.updatedAt).slice(0, 10)}</span></li>)}</ul> : <p className="text-sm text-fg-muted">{t('noStale')}</p>}
    </div>
  );
}

function AskTab() {
  const t = useTranslations('insights');
  const [question, setQuestion] = useState('');
  const ask = useMutation({ mutationFn: async () => (await api.post<ItemResponse<Ask>>('/insights/ask', { question })).data, onError: (e) => notify.error(e) });
  const max = Math.max(1, ...(ask.data?.chart.points.map((p) => p.value ?? 0) ?? [1]));
  return (
    <div className="flex flex-col gap-3">
      <Field label={t('askLabel')} hint={t('askHint')}>{(id) => <Input id={id} value={question} placeholder={t('askPlaceholder')} onChange={(e) => setQuestion(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && question.trim().length > 2 && ask.mutate()} />}</Field>
      <div><Button variant="primary" disabled={question.trim().length < 3 || ask.isPending} onClick={() => ask.mutate()}>{t('ask')}</Button></div>
      {ask.data && (
        <Card className="p-3">
          <p className="text-sm text-fg-muted">{ask.data.translation.interpretation}</p>
          {ask.data.translation.notes.map((n) => <p key={n} className="text-sm text-warning">{n}</p>)}
          <ul className="mt-3 flex flex-col gap-1">{ask.data.chart.points.map((p) => (
            <li key={p.key} className="flex items-center gap-2 text-sm"><span className="w-32 truncate">{p.label}</span><span className="h-3 rounded bg-primary" style={{ width: `${((p.value ?? 0) / max) * 60}%` }} /><span className="tabular-nums">{p.value}</span></li>
          ))}</ul>
        </Card>
      )}
    </div>
  );
}

export function InsightsPage() {
  const t = useTranslations('insights');
  return (
    <div className="p-4">
      <BreadcrumbSlot><Breadcrumb navLabel={t('breadcrumb')} items={[{ label: t('title') }]} /></BreadcrumbSlot>
      <PageTitle>{t('title')}</PageTitle>
      <Tabs items={[
        { value: 'scores', label: t('tabs.scores'), content: <ScoresTab /> },
        { value: 'ask', label: t('tabs.ask'), content: <AskTab /> },
        { value: 'anomalies', label: t('tabs.anomalies'), content: <AnomaliesTab /> },
        { value: 'quality', label: t('tabs.quality'), content: <QualityTab /> },
      ]} />
    </div>
  );
}
