'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Badge, Button, Card, EmptyState, Skeleton } from '@kasuwa/ui';
import { BreadcrumbSlot, PageActions } from '@/shell/page-chrome';
import { useInstalledApps } from './use-apps';
import { LoadError } from '@/shell/load-error';

const statusTone = { installed: 'primary', failed: 'danger' } as const;

/** Settings > Apps: everything installed in this workspace. */
export function InstalledAppsPage() {
  const t = useTranslations('apps');
  const { tenant } = useParams<{ tenant: string }>();
  const apps = useInstalledApps();
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4 p-6">
      <BreadcrumbSlot><span className="font-medium">{t('title')}</span></BreadcrumbSlot>
      <PageActions>
        <Link href={`/${tenant}/marketplace`}><Button variant="primary" size="sm">{t('browse')}</Button></Link>
        <Link href={`/${tenant}/settings/apps/developer`}><Button variant="secondary" size="sm">{t('developer')}</Button></Link>
      </PageActions>
      <h1 className="text-xl font-semibold">{t('title')}</h1>
      {apps.error ? <LoadError error={apps.error} onRetry={() => void apps.refetch()} /> : null}
      {apps.isPending ? <Skeleton className="h-24 w-full" /> : null}
      {apps.data?.length === 0 ? (
        <EmptyState title={t('empty.title')} description={t('empty.description')} action={<Link href={`/${tenant}/marketplace`}><Button variant="primary">{t('browse')}</Button></Link>} />
      ) : null}
      <ul className="flex flex-col gap-3">
        {apps.data?.map((a) => (
          <li key={a.id}>
            <Link href={`/${tenant}/settings/apps/${a.id}`} className="block">
              <Card className="flex items-center justify-between gap-3 p-4 hover:bg-surface-hover">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-medium">{a.name}</span>
                    <span className="text-sm text-fg-muted">v{a.version}</span>
                  </div>
                  {a.error ? <p className="truncate text-sm text-danger">{a.error}</p> : null}
                </div>
                <div className="flex items-center gap-2">
                  {a.health ? <Badge tone={a.health.ok ? 'neutral' : 'danger'}>{a.health.ok ? t('healthy') : t('unhealthy')}</Badge> : null}
                  <Badge tone={statusTone[a.status as keyof typeof statusTone] ?? 'accent'}>{t(`status.${a.status}` as never)}</Badge>
                </div>
              </Card>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
