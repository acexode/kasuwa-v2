'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { Button, Card, Input, Skeleton, Tag } from '@kasuwa/ui';
import { post, useAct, useGet } from '@/features/telephony/hooks';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import { ApprovalTag, type ClientApproval } from './client-approval';

type Script = { id: string; name: string; campaign: string | null; active: boolean; publishedVersions: number; draftVersions: number; clientApproval?: ClientApproval };

export function ScriptsPage() {
  const t = useTranslations('scripting');
  const { tenant } = useParams<{ tenant: string }>();
  const scripts = useGet<Script[]>('/scripts');
  const [name, setName] = useState('');
  const [campaign, setCampaign] = useState('');
  const create = useAct(() => post('/scripts', { name, campaign: campaign || null }), { onDone: () => { setName(''); setCampaign(''); } });
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4 p-6">
      <BreadcrumbSlot><span className="font-medium">{t('title')}</span></BreadcrumbSlot>
      <h1 className="text-xl font-semibold">{t('title')}</h1>
      <Card className="flex flex-wrap items-end gap-2">
        <Input aria-label={t('name')} placeholder={t('name')} value={name} onChange={(e) => setName(e.target.value)} />
        <Input aria-label={t('campaign')} placeholder={t('campaign')} value={campaign} onChange={(e) => setCampaign(e.target.value)} />
        <Button disabled={!name} onClick={() => create.mutate(undefined)}>{t('create')}</Button>
      </Card>
      {scripts.isLoading ? <Skeleton className="h-16" /> : scripts.data?.map((s) => (
        <Card key={s.id} className="flex items-center gap-2">
          <Link href={`/${tenant}/settings/scripts/${s.id}`} className="font-medium text-primary hover:underline">{s.name}</Link>
          {s.campaign && <Tag>{s.campaign}</Tag>}
          <Tag color={s.publishedVersions ? 'green' : 'gray'}>{t('published', { count: s.publishedVersions })}</Tag>
          {s.draftVersions > 0 && <Tag color="amber">{t('drafts', { count: s.draftVersions })}</Tag>}
          <ApprovalTag approval={s.clientApproval} />
        </Card>
      ))}
      {!scripts.isLoading && !scripts.data?.length && <p className="text-fg-muted">{t('empty')}</p>}
    </div>
  );
}
