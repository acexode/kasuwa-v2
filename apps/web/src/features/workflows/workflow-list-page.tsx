'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import { Badge, Banner, Button, Dialog, EmptyState, Field, Input, Skeleton } from '@kasuwa/ui';
import { useWfMutation, useWfQuery, wfApi } from './api';

export function WorkflowListPage() {
  const t = useTranslations('workflows');
  const { tenant } = useParams<{ tenant: string }>();
  const router = useRouter();
  const list = useWfQuery(['workflows'], wfApi.workflows);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const create = useWfMutation((n: string) => wfApi.create(n), [['workflows']]);
  const dup = useWfMutation((id: string) => wfApi.duplicate(id), [['workflows']]);

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4 p-6">
      <div className="flex items-center justify-between">
        <h1 className="text-lg font-semibold">{t('list.title')}</h1>
        <Button onClick={() => setOpen(true)}>{t('list.new')}</Button>
      </div>
      {list.isLoading && <Skeleton className="h-32 w-full" />}
      {list.isError && <Banner tone="danger">{t('errors.load')}</Banner>}
      {list.data?.length === 0 && <EmptyState title={t('list.empty')} description={t('list.emptyHint')} />}
      <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
        {list.data?.map((w) => (
          <li key={w.id} className="flex items-center gap-3 px-4 py-3">
            <Link href={`/${tenant}/workflows/${w.id}`} className="flex-1 font-medium text-primary">{w.name}</Link>
            {w.triggerType && <span className="text-sm text-fg-muted">{w.triggerType}</span>}
            <Badge tone={w.activeVersionId ? 'accent' : 'neutral'}>{w.activeVersionId ? t('status.ACTIVE') : t('status.DRAFT')}</Badge>
            <Link href={`/${tenant}/workflows/${w.id}/runs`} className="text-sm text-fg-muted">{t('editor.runs')}</Link>
            <Button size="sm" variant="ghost" onClick={() => dup.mutate(w.id)}>{t('list.duplicate')}</Button>
          </li>
        ))}
      </ul>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title={t('list.new')}
        footer={<Button disabled={!name.trim() || create.isPending} onClick={() => create.mutate(name.trim(), { onSuccess: (w) => { setOpen(false); setName(''); router.push(`/${tenant}/workflows/${w.id}`); } })}>{t('list.create')}</Button>}
      >
        <Field label={t('panel.name')}>{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} autoFocus />}</Field>
      </Dialog>
    </div>
  );
}
