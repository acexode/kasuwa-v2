'use client';

import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { Skeleton } from '@kasuwa/ui';
import type { WidgetProps } from '@/features/layouts/types';
import { useObjectMeta } from '@/features/objects/use-object';
import { aggregateRecords, type AggRow } from '@/features/views/aggregate-data';
import type { ChartResult } from '@/features/views/data';
import { getTenant } from '@/lib/api';
import type { FieldMetadata, Filter } from '@/lib/contracts';
import { qk } from '@/lib/query-client';
import { Chart, type ChartKind } from './charts-lazy';
import { KpiValue } from './kpi-value';
import { LoadError } from '@/shell/load-error';

/** Turns aggregate rows into the shape the chart components draw (labels from the group field's options). */
export function toChartResult(rows: AggRow[], groupField: FieldMetadata | undefined, valueType: ChartResult['meta']['valueType'], object: string, empty: string): ChartResult {
  const labels = new Map((groupField?.options ?? []).map((o) => [o.value, o.label]));
  const points = rows.map((r) => ({ key: r.key ?? '', label: r.key === null ? empty : (labels.get(r.key) ?? r.key), value: r.values[0] ?? null }));
  return { points, seriesKeys: [], meta: { object, valueType, totalRows: points.length, truncated: false } };
}

/**
 * CHART widget. Config: `object` (default: the record's own object), optional `relationField` (limit to records
 * related to this one), `groupBy`, `op` (default count), `field`, `kind` (BAR, LINE, PIE, FUNNEL or KPI).
 */
export function ChartWidget({ widget, object: recordObject, recordId, editing }: WidgetProps) {
  const t = useTranslations('dashboards');
  const object = String(widget.config.object ?? recordObject);
  const relationField = String(widget.config.relationField ?? '');
  const groupBy = String(widget.config.groupBy ?? '');
  const op = String(widget.config.op ?? 'count');
  const field = String(widget.config.field ?? '');
  const kind = String(widget.config.kind ?? 'BAR');
  const meta = useObjectMeta(object);
  const filter: Filter | undefined = relationField ? ({ [relationField]: { eq: recordId } } as Filter) : undefined;
  const q = useQuery({
    queryKey: qk(getTenant(), 'records', object, 'record-chart', recordId, relationField, groupBy, op, field),
    enabled: !editing && !!meta.data && (!!groupBy || kind === 'KPI'),
    queryFn: () => aggregateRecords(object, { filter, groupBy: groupBy && kind !== 'KPI' ? { field: groupBy } : undefined, aggregates: [{ op, field: field || undefined }] }),
  });
  if (editing) return <p className="text-sm text-fg-muted">{t('widget.BAR')}</p>;
  if (kind !== 'KPI' && !groupBy) return <p className="text-sm text-fg-muted">{t('configure')}</p>;
  if (q.isPending || !meta.data) return <Skeleton className="h-40 w-full" />;
  if (q.error) return <LoadError error={q.error} onRetry={() => void q.refetch()} />;
  const fields = meta.data.fields as FieldMetadata[];
  const valueType = fields.find((f) => f.apiName === field)?.type === 'CURRENCY' && op !== 'count' ? 'CURRENCY' : op.startsWith('percent') ? 'PERCENT' : 'NUMBER';
  const res = toChartResult(q.data, fields.find((f) => f.apiName === groupBy), valueType, object, t('none'));
  return <div className="h-56">{kind === 'KPI' ? <KpiValue res={res} /> : <Chart kind={kind as ChartKind} res={res} />}</div>;
}
