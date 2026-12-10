'use client';

import dynamic from 'next/dynamic';
import { useParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Banner, EmptyState, Skeleton } from '@kasuwa/ui';
import { useLowBandwidth } from '@/features/offline/low-bandwidth';
import { FilterChip, RelayHeader, RelayPage, Crumbs, Surface } from '@/features/relay/relay-ui';
import { useMapPoints } from './use-map-points';

// Leaflet only loads when the page is shown.
const MapCanvas = dynamic(() => import('@/features/map/map-canvas'), { ssr: false, loading: () => <Skeleton className="h-full min-h-80 w-full" /> });
const OBJECTS = ['checkIn', 'company'];

/** Field check-ins (or accounts) on a map of Nigeria, with the list of stops beside it. */
export function FieldMapPage() {
  const t = useTranslations('w24d.fieldMap');
  const { tenant } = useParams<{ tenant: string }>();
  const low = useLowBandwidth();
  const [object, setObject] = useState('checkIn');
  const points = useMapPoints(object);
  const data = points.data;
  return (
    <RelayPage>
      <Crumbs items={[{ label: t('home'), href: `/${tenant}` }, t('title')]} />
      <RelayHeader title={t('title')} count={data ? data.points.length : undefined} subtitle={t('subtitle')}
        actions={<FilterChip label={t('show')} idle={t('show')} value={object} onChange={setObject} anyLabel={t('checkIns')} prefix={false} options={OBJECTS.map((o) => ({ value: o, label: t(`objects.${o}`) }))} />} />
      {points.error ? <Banner tone="danger" title={t('loadError')} /> : null}
      <Surface className="flex min-h-[560px] flex-col md:flex-row">
        <div className="min-h-80 flex-1">
          {points.isLoading ? <Skeleton className="h-full min-h-80 w-full" /> : low ? <Banner tone="info" title={t('lowBandwidth')} />
            : data?.points.length ? <MapCanvas points={data.points} onOpen={() => undefined} label={t('mapLabel')} />
            : <EmptyState align="center" title={t('empty')} description={t('emptyHint')} />}
        </div>
        <aside className="flex w-full flex-col gap-2 overflow-auto border-t border-divider p-4 md:w-[320px] md:border-t-0 md:border-l">
          <strong className="text-lg">{t('stops', { count: data?.points.length ?? 0 })}</strong>
          {data && data.unlocated > 0 ? <p className="m-0 text-[13px] text-slate">{t('unlocated', { count: data.unlocated })}</p> : null}
          <ol className="m-0 flex list-none flex-col p-0">
            {(data?.points ?? []).map((p) => <li key={p.id} className="truncate border-b border-divider py-2.5 text-[14px] last:border-b-0">{p.label}</li>)}
          </ol>
        </aside>
      </Surface>
    </RelayPage>
  );
}
