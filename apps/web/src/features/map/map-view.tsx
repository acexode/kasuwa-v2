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
      <aside className="flex w-full flex-col gap-2 overflow-auto border-t border-border p-3 md:w-72 md:border-l md:border-t-0">
        <div className="flex items-center justify-between gap-2">
          <strong>{t('stops', { count: points.length })}</strong>
          <Button size="sm" leftIcon={<Route size={14} />} loading={busy} disabled={points.length < 2} onClick={() => void plan()}>{t('planRoute')}</Button>
        </div>
        {unlocated > 0 && <p className="text-sm text-fg-muted">{t('unlocated', { count: unlocated })}</p>}
        {error && <Banner tone="danger" title={t('routeFailed')} />}
        {route && (
          <p className="text-sm text-fg-muted" data-testid="route-total">
            {t('routeTotal', { km: (total / 1000).toFixed(1) })}{' '}
            <a className="text-primary underline" href={directionsUrl(route)} target="_blank" rel="noreferrer">{t('directions')}</a>
          </p>
        )}
        <ol className="flex flex-col gap-1">
          {shown.map((p, i) => (
            <li key={p.id}>
              <button type="button" className="w-full truncate rounded px-2 py-1 text-left hover:bg-surface-hover" onClick={() => open(p.id)}>
                {route && <span className="mr-2 tabular-nums text-fg-muted">{i + 1}.</span>}{p.label}
              </button>
            </li>
          ))}
        </ol>
      </aside>
    </div>
  );
}
