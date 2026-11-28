'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { Button, Card, Input, Select, Skeleton, Tag } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { post, useAct, useGet } from '@/features/telephony/hooks';
import { BreadcrumbSlot } from '@/shell/page-chrome';

type Board = { id: string; name: string; source: string; campaign: string | null; slaSeconds: number };

export function WallboardsPage() {
  const t = useTranslations('wallboards');
  const { tenant } = useParams<{ tenant: string }>();
  const boards = useGet<Board[]>('/wallboards');
  const [f, setF] = useState({ name: '', source: 'computed', campaign: '', sla: '20' });
  const create = useAct(() => post('/wallboards', { name: f.name, source: f.source, campaign: f.campaign || null, slaSeconds: Number(f.sla) || 20 }), { onDone: () => setF({ ...f, name: '' }) });
  const del = useAct((id: string) => api.delete(`/wallboards/${id}`));
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4 p-6">
      <BreadcrumbSlot><span className="font-medium">{t('title')}</span></BreadcrumbSlot>
      <h1 className="text-xl font-semibold">{t('title')}</h1>
      <Card className="grid gap-2 sm:grid-cols-4">
        <Input aria-label={t('name')} placeholder={t('name')} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        <Select aria-label={t('sourceLabel')} value={f.source} onValueChange={(v) => setF({ ...f, source: v })} options={[{ value: 'computed', label: t('sourceComputed') }, { value: 'dialler', label: t('sourceDialler') }]} />
        <Input aria-label={t('campaign')} placeholder={t('campaign')} value={f.campaign} onChange={(e) => setF({ ...f, campaign: e.target.value })} />
        <Input aria-label={t('slaSeconds')} type="number" min={1} value={f.sla} onChange={(e) => setF({ ...f, sla: e.target.value })} />
        <div><Button variant="primary" disabled={!f.name} onClick={() => create.mutate(undefined)}>{t('create')}</Button></div>
      </Card>
      {boards.isLoading ? <Skeleton className="h-16" /> : boards.data?.map((b) => (
        <Card key={b.id} className="flex items-center gap-2">
          <Link href={`/tv/${tenant}/wallboard/${b.id}`} className="font-medium text-primary hover:underline">{b.name}</Link>
          <Tag>{b.source}</Tag>{b.campaign && <Tag>{b.campaign}</Tag>}
          <Button size="sm" variant="danger" className="ml-auto" onClick={() => del.mutate(b.id)}>{t('delete')}</Button>
        </Card>
      ))}
      {!boards.isLoading && !boards.data?.length && <p className="text-fg-muted">{t('empty')}</p>}
    </div>
  );
}
