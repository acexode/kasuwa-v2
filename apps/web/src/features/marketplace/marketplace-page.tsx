'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Badge, Card, EmptyState, Input, Skeleton } from '@kasuwa/ui';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import { BillingLabel } from '@/features/settings/apps/permission-summary';
import { useMarketplace } from '@/features/settings/apps/use-apps';
import { LoadError } from '@/shell/load-error';

/** Browse the catalogue: bundled apps and npm packages tagged `kasuwa-app`. */
export function MarketplacePage() {
  const t = useTranslations('marketplace');
  const { tenant } = useParams<{ tenant: string }>();
  const [q, setQ] = useState('');
  const list = useMarketplace(q.trim());
  const featured = list.data?.filter((l) => l.isFeatured) ?? [];
  const rest = list.data?.filter((l) => !l.isFeatured) ?? [];
  const card = (l: NonNullable<typeof list.data>[number]) => (
    <li key={l.slug}>
      <Link href={`/${tenant}/marketplace/${l.slug}`} className="block h-full">
        <Card className="flex h-full flex-col gap-2 p-4 hover:bg-surface-hover">
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium">{l.name}</span>
            <Badge tone={l.source === 'bundled' ? 'primary' : 'neutral'}>{t(`source.${l.source}`)}</Badge>
          </div>
          <p className="line-clamp-2 text-base text-fg-muted">{l.description}</p>
          <p className="mt-auto text-sm text-fg-muted"><BillingLabel billing={l.billing} />{l.author ? ` · ${l.author}` : ''}</p>
        </Card>
      </Link>
    </li>
  );
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4 p-6">
      <BreadcrumbSlot><span className="font-medium">{t('title')}</span></BreadcrumbSlot>
      <h1 className="text-xl font-semibold">{t('title')}</h1>
      <Input aria-label={t('search')} placeholder={t('search')} value={q} onChange={(e) => setQ(e.target.value)} />
      {list.error ? <LoadError error={list.error} onRetry={() => void list.refetch()} /> : null}
      {list.isPending ? <Skeleton className="h-32 w-full" /> : null}
      {list.data?.length === 0 ? <EmptyState title={t('empty.title')} description={t('empty.description')} /> : null}
      {featured.length ? (
        <section className="flex flex-col gap-2">
          <h2 className="font-medium">{t('featured')}</h2>
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{featured.map(card)}</ul>
        </section>
      ) : null}
      {rest.length ? (
        <section className="flex flex-col gap-2">
          {featured.length ? <h2 className="font-medium">{t('all')}</h2> : null}
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{rest.map(card)}</ul>
        </section>
      ) : null}
    </div>
  );
}
