'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { Button, Card, Input, Select, Skeleton, Tag } from '@kasuwa/ui';
import { post, useAct, useGet } from '@/features/telephony/hooks';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import { QaNav } from './qa-nav';

type Dispute = { id: string; evaluationId: string; reason: string; status: string; score: number | null; resolutionNote: string | null; adjustedScore: number | null };

function Resolve({ d }: { d: Dispute }) {
  const t = useTranslations('qa.disputes');
  const [decision, setDecision] = useState<'uphold' | 'reject'>('reject');
  const [note, setNote] = useState('');
  const [score, setScore] = useState('');
  const resolve = useAct(() => post(`/qa/disputes/${d.id}/resolve`, { decision, note, adjustedScore: decision === 'uphold' && score !== '' ? Number(score) : undefined }), { success: t('resolved') });
  return (
    <div className="flex flex-wrap items-end gap-2">
      <Select aria-label={t('decision')} value={decision} onValueChange={(v) => setDecision(v as 'uphold' | 'reject')} options={[{ value: 'uphold', label: t('uphold') }, { value: 'reject', label: t('reject') }]} />
      {decision === 'uphold' && <Input aria-label={t('adjustedScore')} type="number" min={0} max={100} className="w-28" placeholder={t('adjustedScore')} value={score} onChange={(e) => setScore(e.target.value)} />}
      <Input aria-label={t('note')} placeholder={t('note')} value={note} onChange={(e) => setNote(e.target.value)} />
      <Button variant="primary" disabled={!note} loading={resolve.isPending} onClick={() => resolve.mutate(undefined)}>{t('resolve')}</Button>
    </div>
  );
}

export function DisputesPage() {
  const t = useTranslations('qa.disputes');
  const { tenant } = useParams<{ tenant: string }>();
  const list = useGet<Dispute[]>('/qa/disputes');
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4 p-6">
      <BreadcrumbSlot><span className="font-medium">{t('title')}</span></BreadcrumbSlot>
      <h1 className="text-xl font-semibold">{t('title')}</h1>
      <QaNav />
      {list.isLoading ? <Skeleton className="h-20" /> : list.data?.map((d) => (
        <Card key={d.id} className="flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <Link href={`/${tenant}/qa/evaluations/${d.evaluationId}`} className="text-primary hover:underline">{t('evaluation')}</Link>
            <Tag color={d.status === 'OPEN' ? 'amber' : d.status === 'UPHELD' ? 'green' : 'gray'}>{d.status}</Tag>
            {d.score !== null && <span className="ml-auto">{d.score}%</span>}
          </div>
          <p className="text-sm">{d.reason}</p>
          {d.status === 'OPEN' ? <Resolve d={d} /> : d.resolutionNote && <p className="text-sm text-fg-muted">{d.resolutionNote}</p>}
        </Card>
      ))}
      {!list.isLoading && !list.data?.length && <p className="text-fg-muted">{t('empty')}</p>}
    </div>
  );
}
