'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Badge, Breadcrumb, Button, Card, EmptyState, Field, Input, Skeleton, Textarea } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import { useRegistrations } from './use-apps';
import { LoadError } from '@/shell/load-error';

/** Developer area: the apps your workspace has registered, with manual publish and npm import. */
export function DeveloperPage() {
  const t = useTranslations('apps.developerPage');
  const ta = useTranslations('apps');
  const { tenant } = useParams<{ tenant: string }>();
  const qc = useQueryClient();
  const regs = useRegistrations();
  const [manifest, setManifest] = useState('');
  const [npm, setNpm] = useState('');
  const refresh = () => void qc.invalidateQueries({ queryKey: qk(getTenant(), 'apps', 'registrations') });

  const publish = useMutation({
    mutationFn: () => api.post('/apps/registrations', { manifest: JSON.parse(manifest) as unknown }),
    onSuccess: () => { notify.success(t('published')); setManifest(''); refresh(); },
    onError: (e) => notify.error(e),
  });
  const importNpm = useMutation({
    mutationFn: () => api.post('/apps/marketplace/import', { npm: npm.trim() }),
    onSuccess: () => { notify.success(t('imported')); setNpm(''); refresh(); },
    onError: (e) => notify.error(e),
  });

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4 p-6">
      <BreadcrumbSlot><Breadcrumb items={[{ label: ta('title'), href: `/${tenant}/settings/apps` }, { label: t('title') }]} navLabel={ta('title')} /></BreadcrumbSlot>
      <h1 className="text-xl font-semibold">{t('title')}</h1>
      <p className="text-fg-muted">{t('intro')}</p>

      <Card className="flex flex-col gap-3 p-4">
        <h2 className="font-medium">{t('registrations')}</h2>
        {regs.isPending ? <Skeleton className="h-16 w-full" /> : null}
        {regs.error ? <LoadError error={regs.error} onRetry={() => void regs.refetch()} /> : null}
        {regs.data?.length === 0 ? <EmptyState title={t('none.title')} description={t('none.description')} /> : null}
        <ul className="flex flex-col gap-2">
          {regs.data?.map((r) => (
            <li key={r.id} className="flex items-center justify-between gap-2">
              <div><span className="font-medium">{r.name}</span> <span className="font-mono text-sm text-fg-muted">{r.slug}@{r.latestVersion ?? '-'}</span></div>
              <div className="flex gap-1"><Badge>{r.sourceType}</Badge>{r.isPublic ? <Badge tone="primary">{t('public')}</Badge> : null}</div>
            </li>
          ))}
        </ul>
      </Card>

      <Card className="flex flex-col gap-3 p-4">
        <h2 className="font-medium">{t('publishTitle')}</h2>
        <p className="text-sm text-fg-muted">{t('publishHint')}</p>
        <Field label={t('manifest')}>{(id) => <Textarea id={id} rows={8} value={manifest} onChange={(e) => setManifest(e.target.value)} className="font-mono text-sm" />}</Field>
        <div><Button variant="primary" disabled={!manifest.trim() || publish.isPending} onClick={() => publish.mutate()}>{t('publish')}</Button></div>
      </Card>

      <Card className="flex flex-col gap-3 p-4">
        <h2 className="font-medium">{t('npmTitle')}</h2>
        <Field label={t('npmPackage')} hint={t('npmHint')}>{(id) => <Input id={id} value={npm} onChange={(e) => setNpm(e.target.value)} placeholder="@acme/kasuwa-widgets" />}</Field>
        <div><Button variant="secondary" disabled={!npm.trim() || importNpm.isPending} onClick={() => importNpm.mutate()}>{t('import')}</Button></div>
      </Card>
    </div>
  );
}
