'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Banner, Skeleton, Switch } from '@kasuwa/ui';
import { SettingsPage } from '@/features/settings/chrome';
import type { AdminObject } from './admin-model';
import { useAdminObjects } from './objects-admin-page';

export type Edge = { from: string; to: string; field: string };

/** One edge per active RELATION field whose target is another listed object (self relations are drawn as a label only). */
export function relationEdges(objects: AdminObject[]): Edge[] {
  const names = new Set(objects.map((o) => o.apiName));
  const out: Edge[] = [];
  for (const o of objects) {
    for (const f of o.fields) {
      const target = f.relation?.targetObject;
      if (f.isActive && f.type === 'RELATION' && target && names.has(target) && target !== o.apiName) out.push({ from: o.apiName, to: target, field: f.label });
    }
  }
  return out;
}

const COLS = 4;
const W = 168;
const H = 56;
const GX = 56;
const GY = 48;

/** Box centres on a grid, row by row. Pure so it can be tested. */
export function layoutBoxes(names: string[]): Map<string, { x: number; y: number }> {
  return new Map(names.map((n, i) => [n, { x: (i % COLS) * (W + GX) + W / 2, y: Math.floor(i / COLS) * (H + GY) + H / 2 }]));
}

/** Entity diagram of the data model: objects as boxes, relation fields as lines. */
export function DataModelOverviewPage() {
  const t = useTranslations('dataModel.overview');
  const { tenant } = useParams<{ tenant: string }>();
  const q = useAdminObjects();
  const [custom, setCustom] = useState(false);
  const objects = useMemo(() => (q.data ?? []).filter((o) => o.isActive && (!custom || o.isCustom)), [q.data, custom]);
  const edges = useMemo(() => relationEdges(objects), [objects]);
  const pos = useMemo(() => layoutBoxes(objects.map((o) => o.apiName)), [objects]);
  const rows = Math.ceil(objects.length / COLS);
  const width = COLS * W + (COLS - 1) * GX;
  const height = Math.max(1, rows) * H + Math.max(0, rows - 1) * GY;
  return (
    <SettingsPage title={t('title')} description={t('description')} wide crumbs={[{ label: t('dataModel'), href: `/${tenant}/settings/data-model` }]}>
      <Switch label={t('customOnly')} checked={custom} onCheckedChange={setCustom} />
      {q.isLoading ? <Skeleton className="h-64 w-full" /> : null}
      {q.error ? <Banner tone="danger">{t('loadError')}</Banner> : null}
      {objects.length > 0 ? (
        <div className="overflow-x-auto rounded-lg border border-border bg-surface p-4">
          <svg role="img" aria-label={t('title')} viewBox={`0 0 ${width} ${height}`} width={width} height={height} className="mx-auto">
            {edges.map((e, i) => {
              const a = pos.get(e.from)!;
              const b = pos.get(e.to)!;
              return <line key={`${e.from}-${e.to}-${i}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} className="stroke-border" strokeWidth={1.5} />;
            })}
            {objects.map((o) => {
              const p = pos.get(o.apiName)!;
              return (
                <a key={o.id} href={`/${tenant}/settings/data-model/${o.id}`}>
                  <rect x={p.x - W / 2} y={p.y - H / 2} width={W} height={H} rx={8} className={`stroke-border ${o.isCustom ? 'fill-tag-purple' : 'fill-bg-subtle'}`} />
                  <text x={p.x} y={p.y - 4} textAnchor="middle" className="fill-fg text-sm font-medium">{o.labelPlural}</text>
                  <text x={p.x} y={p.y + 14} textAnchor="middle" className="fill-fg-muted text-xs">{t('fieldCount', { n: o.fields.filter((f) => f.isActive).length })}</text>
                </a>
              );
            })}
          </svg>
        </div>
      ) : null}
      <h2 className="font-semibold">{t('relations')}</h2>
      <ul className="flex flex-col gap-1 text-sm">
        {edges.map((e, i) => (
          <li key={i}><Link className="hover:underline" href={`/${tenant}/settings/data-model`}>{e.from}</Link> <span className="text-fg-muted">{'->'} {e.field} {'->'}</span> {e.to}</li>
        ))}
        {edges.length === 0 ? <li className="text-fg-muted">{t('noRelations')}</li> : null}
      </ul>
    </SettingsPage>
  );
}
