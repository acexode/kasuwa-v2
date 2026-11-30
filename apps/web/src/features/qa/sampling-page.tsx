'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, Card, Input, Select, Skeleton, Tag } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { post, useAct, useGet } from '@/features/telephony/hooks';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import { QaNav } from './qa-nav';
import type { Scorecard } from './scorecards-page';

type Rule = { id: string; name: string; scorecardId: string; percent: number; perAgentMax: number | null; active: boolean; lastRunAt: string | null; criteria: Record<string, unknown> };

export function SamplingPage() {
  const t = useTranslations('qa.sampling');
  const rules = useGet<Rule[]>('/qa/sampling-rules');
  const cards = useGet<Scorecard[]>('/qa/scorecards');
  const [f, setF] = useState({ name: '', scorecardId: '', percent: '5', perAgentMax: '', campaign: '', direction: '' });
  const [result, setResult] = useState<Record<string, number>>({});
  const create = useAct(() => post('/qa/sampling-rules', {
    name: f.name, scorecardId: f.scorecardId, percent: Number(f.percent), perAgentMax: f.perAgentMax ? Number(f.perAgentMax) : null,
    criteria: { campaign: f.campaign || undefined, direction: f.direction || undefined },
  }), { onDone: () => setF({ ...f, name: '' }) });
  const run = useAct((id: string) => post<{ created: number }>(`/qa/sampling-rules/${id}/run`, {}).then((r) => ({ id, created: r.created })), { onDone: (r) => setResult((x) => ({ ...x, [r.id]: r.created })) });
  const del = useAct((id: string) => api.delete(`/qa/sampling-rules/${id}`));
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4 p-6">
      <BreadcrumbSlot><span className="font-medium">{t('title')}</span></BreadcrumbSlot>
      <h1 className="text-xl font-semibold">{t('title')}</h1>
      <QaNav />
      <Card className="grid gap-2 sm:grid-cols-3">
        <Input aria-label={t('name')} placeholder={t('name')} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        <Select aria-label={t('scorecard')} placeholder={t('scorecard')} value={f.scorecardId} onValueChange={(v) => setF({ ...f, scorecardId: v })} options={(cards.data ?? []).map((c) => ({ value: c.id, label: c.name }))} />
        <Input aria-label={t('percent')} type="number" min={0} max={100} value={f.percent} onChange={(e) => setF({ ...f, percent: e.target.value })} />
        <Input aria-label={t('perAgentMax')} type="number" min={1} placeholder={t('perAgentMax')} value={f.perAgentMax} onChange={(e) => setF({ ...f, perAgentMax: e.target.value })} />
        <Input aria-label={t('campaign')} placeholder={t('campaign')} value={f.campaign} onChange={(e) => setF({ ...f, campaign: e.target.value })} />
        <Select aria-label={t('direction')} placeholder={t('direction')} value={f.direction} onValueChange={(v) => setF({ ...f, direction: v === 'any' ? '' : v })} options={[{ value: 'any', label: t('any') }, { value: 'INBOUND', label: t('inbound') }, { value: 'OUTBOUND', label: t('outbound') }]} />
        <div><Button variant="primary" disabled={!f.name || !f.scorecardId} onClick={() => create.mutate(undefined)}>{t('create')}</Button></div>
      </Card>
      {rules.isLoading ? <Skeleton className="h-16" /> : rules.data?.map((r) => (
        <Card key={r.id} className="flex items-center gap-2">
          <strong>{r.name}</strong><Tag>{r.percent}%</Tag>{r.perAgentMax && <Tag>{t('max', { count: r.perAgentMax })}</Tag>}
          {result[r.id] !== undefined && <span className="text-sm text-fg-muted">{t('created', { count: result[r.id] ?? 0 })}</span>}
          <span className="ml-auto flex gap-2"><Button size="sm" loading={run.isPending} onClick={() => run.mutate(r.id)}>{t('run')}</Button><Button size="sm" variant="danger" onClick={() => del.mutate(r.id)}>{t('delete')}</Button></span>
        </Card>
      ))}
    </div>
  );
}
