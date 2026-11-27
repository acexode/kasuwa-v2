'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button, Card, Checkbox, Input, Select, Skeleton, Tag } from '@kasuwa/ui';
import { post, useAct, useGet } from '@/features/telephony/hooks';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import { QaNav } from './qa-nav';
import type { Scorecard } from './scorecards-page';

export type Evaluation = { id: string; callId: string; status: string; score: number | null; passed: boolean | null; aiGenerated: boolean; autoFailed: boolean; agentId: string | null };

export function EvaluationsPage() {
  const t = useTranslations('qa.evaluations');
  const { tenant } = useParams<{ tenant: string }>();
  const router = useRouter();
  const [mine, setMine] = useState(false);
  const [callId, setCallId] = useState('');
  const [cardId, setCardId] = useState('');
  const evals = useGet<Evaluation[]>(`/qa/evaluations${mine ? '?mine=true' : ''}`);
  const cards = useGet<Scorecard[]>('/qa/scorecards');
  const go = (e: { id: string }) => router.push(`/${tenant}/qa/evaluations/${e.id}`);
  const create = useAct(() => post<{ id: string }>('/qa/evaluations', { callId, scorecardId: cardId }), { onDone: go });
  const ai = useAct(() => post<{ id: string }>('/qa/evaluations/ai-score', { callId, scorecardId: cardId }), { success: t('aiDrafted'), onDone: go });
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4 p-6">
      <BreadcrumbSlot><span className="font-medium">{t('title')}</span></BreadcrumbSlot>
      <h1 className="text-xl font-semibold">{t('title')}</h1>
      <QaNav />
      <Card className="flex flex-wrap items-end gap-2">
        <Input aria-label={t('callId')} placeholder={t('callId')} value={callId} onChange={(e) => setCallId(e.target.value)} />
        <Select aria-label={t('scorecard')} placeholder={t('scorecard')} value={cardId} onValueChange={setCardId} options={(cards.data ?? []).filter((c) => c.active).map((c) => ({ value: c.id, label: c.name }))} />
        <Button disabled={!callId || !cardId} onClick={() => create.mutate(undefined)}>{t('start')}</Button>
        <Button disabled={!callId || !cardId} loading={ai.isPending} onClick={() => ai.mutate(undefined)}>{t('aiScore')}</Button>
      </Card>
      <Checkbox checked={mine} onCheckedChange={(v) => setMine(v === true)} label={t('mine')} />
      {evals.isLoading ? <Skeleton className="h-20" /> : evals.data?.map((e) => (
        <Card key={e.id} className="flex items-center gap-2">
          <Link href={`/${tenant}/qa/evaluations/${e.id}`} className="font-mono text-sm text-primary hover:underline">{e.callId.slice(0, 8)}</Link>
          <Tag color={e.status === 'SUBMITTED' ? 'green' : e.status === 'DISPUTED' ? 'red' : 'gray'}>{t(`status.${e.status}`)}</Tag>
          {e.aiGenerated && <Tag color="purple">{t('ai')}</Tag>}
          {e.score !== null && <span className="ml-auto font-semibold">{e.score}%</span>}
        </Card>
      ))}
      {!evals.isLoading && !evals.data?.length && <p className="text-fg-muted">{t('empty')}</p>}
    </div>
  );
}
