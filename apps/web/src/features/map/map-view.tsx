'use client';

import { Route } from 'lucide-react';
import { useTranslations } from 'next-intl';
import dynamic from 'next/dynamic';
import { useMemo, useState } from 'react';
import { Banner, Button, EmptyState, Skeleton } from '@kasuwa/ui';
import { api } from '@/lib/api';
import type { FieldMetadata, RecordRow } from '@/lib/contracts';
import { useLowBandwidth } from '@/features/offline/low-bandwidth';
import { directionsUrl, mapFieldOf, pointsFromRows, type MapPoint } from './points';

// Leaflet only loads when a map view is actually shown.
const MapCanvas = dynamic(() => import('./map-canvas'), { ssr: false, loading: () => <Skeleton className="h-80 w-full" /> });

export type MapViewProps = {
  fields: FieldMetadata[];
  settings: Record<string, unknown>;
  rows: RecordRow[];
  titleField?: FieldMetadata;
  onOpenRecord: (row: RecordRow) => void;
};

const labelOf = (titleField: FieldMetadata | undefined) => (r: RecordRow): string => {
  const v = titleField ? r[titleField.apiName] : null;
  if (v && typeof v === 'object') return [(v as { firstName?: string }).firstName, (v as { lastName?: string }).lastName].filter(Boolean).join(' ');
  return typeof v === 'string' ? v : '';
};

/** Records on an OpenStreetMap map, with route ordering for a day's visits. In low-bandwidth mode it is a list, with no tiles. */
export function MapView({ fields, settings, rows, titleField, onOpenRecord }: MapViewProps) {
  const t = useTranslations('map');
  const low = useLowBandwidth();
  const field = mapFieldOf(fields, settings.mapField);
  const { points, unlocated } = useMemo(() => (field ? pointsFromRows(rows, field, labelOf(titleField)) : { points: [] as MapPoint[], unlocated: rows.length }), [rows, field, titleField]);
  const [route, setRoute] = useState<MapPoint[] | null>(null);
  const [total, setTotal] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const byId = useMemo(() => new Map(points.map((p) => [p.id, p])), [points]);

  const plan = async () => {
    setBusy(true);
    setError(false);
    try {
      const res = await api.post<{ data: { order: { id: string }[]; totalMetres: number } }>('/map/route', { points: points.slice(0, 100).map(({ id, lat, lng }) => ({ id, lat, lng })) });
      setRoute(res.data.order.map((p) => byId.get(p.id)).filter((p): p is MapPoint => !!p));
      setTotal(res.data.totalMetres);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  };

  if (!field) return <EmptyState title={t('noField')} description={t('noFieldHint')} />;
  const open = (id: string) => { const r = rows.find((x) => x.id === id); if (r) onOpenRecord(r); };
  const shown = route ?? points;

  return (
    <div className="flex min-h-0 flex-1 flex-col md:flex-row" data-testid="map-view">
      <div className="min-h-80 flex-1">
        {low ? <Banner tone="info" title={t('lowBandwidth')} /> : <MapCanvas points={points} route={route ?? undefined} onOpen={open} label={t('mapLabel')} />}
      </div>
      <aside className="flex w-full flex-col gap-2 overflow-auto border-t border-border p-3 max-md:relative max-md:-mt-4 max-md:max-h-[45%] max-md:gap-0 max-md:rounded-t-[18px] max-md:border-t-0 max-md:bg-surface max-md:p-0 max-md:shadow-[0_-1px_0_var(--k-ring)] md:w-72 md:border-l md:border-t-0">
        <span aria-hidden className="mt-2 mb-1 h-1 w-9 self-center rounded-sm bg-ring-control md:hidden" />
        <div className="flex items-center justify-between gap-2 max-md:px-4 max-md:pt-1.5 max-md:pb-2">
          <strong className="max-md:text-[17px]">{t('stops', { count: points.length })}</strong>
          <Button size="sm" leftIcon={<Route size={14} />} loading={busy} disabled={points.length < 2} onClick={() => void plan()} className="max-md:h-11 max-md:rounded-[10px] max-md:!bg-jade max-md:px-4 max-md:!text-fg-on-primary max-md:shadow-none">{t('planRoute')}</Button>
        </div>
        {unlocated > 0 && <p className="text-sm text-fg-muted max-md:px-4 max-md:pb-2">{t('unlocated', { count: unlocated })}</p>}
        {error && <Banner tone="danger" title={t('routeFailed')} />}
        {route && (
          <p className="text-sm text-fg-muted" data-testid="route-total">
            {t('routeTotal', { km: (total / 1000).toFixed(1) })}{' '}
            <a className="text-primary underline" href={directionsUrl(route)} target="_blank" rel="noreferrer">{t('directions')}</a>
          </p>
        )}
        <ol className="flex flex-col gap-1 max-md:gap-0 max-md:border-t max-md:border-divider">
          {shown.map((p, i) => (
            <li key={p.id} className="max-md:shadow-[inset_0_-1px_0_var(--k-divider)]">
              <button type="button" className="flex w-full items-center gap-3 truncate rounded px-2 py-1 text-left hover:bg-surface-hover max-md:min-h-16 max-md:rounded-none max-md:px-4 max-md:py-2 max-md:text-[15px] max-md:font-semibold" onClick={() => open(p.id)}>
                {route && <span className="mr-2 tabular-nums text-fg-muted max-md:mr-0 max-md:inline-flex max-md:size-6 max-md:shrink-0 max-md:items-center max-md:justify-center max-md:rounded-full max-md:bg-jade max-md:text-[12px] max-md:font-bold max-md:!text-fg-on-primary">{i + 1}<span className="max-md:hidden">.</span></span>}<span className="min-w-0 truncate">{p.label}</span>
              </button>
            </li>
          ))}
        </ol>
      </aside>
    </div>
  );
}
