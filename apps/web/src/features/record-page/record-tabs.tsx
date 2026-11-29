'use client';

import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { Skeleton, Tabs } from '@kasuwa/ui';
import { WIDGET_TYPES, type Layout, type LayoutTab, type LayoutWidget, type WidgetType } from '@/features/layouts/types';
import { useRecordTypes, useResolvedLayout } from '@/features/layouts/use-layouts';
import { WidgetGrid, type WidgetContext } from '@/features/layouts/widget-grid';
import { recordLabel } from './record-label';
import { RecordWorkspace } from './record-workspace';
import type { FieldMetadata, ObjectMetadata, RecordRow } from '@/lib/contracts';

const STANDARD: { id: string; type: WidgetType; key: string }[] = [
  { id: 'home', type: 'FIELDS', key: 'home' },
  { id: 'timeline', type: 'TIMELINE', key: 'timeline' },
  { id: 'tasks', type: 'TASKS', key: 'tasks' },
  { id: 'notes', type: 'NOTES', key: 'notes' },
  { id: 'files', type: 'FILES', key: 'files' },
  { id: 'emails', type: 'EMAILS', key: 'emails' },
  { id: 'calendar', type: 'CALENDAR', key: 'calendar' },
];

/** The tab set used when an object has no layout assigned: Twenty's home, timeline, tasks, notes, files, emails, calendar. */
export function standardTabs(label: (key: string) => string): LayoutTab[] {
  return STANDARD.filter((s) => (WIDGET_TYPES as readonly string[]).includes(s.type)).map((s, i) => ({
    id: `std-${s.id}`,
    title: label(s.key),
    layoutMode: 'vertical',
    position: i,
    widgets: [{ id: `std-${s.id}-w`, type: s.type, title: '', config: {}, grid: { x: 0, y: 0, w: 12, h: 6 }, position: 0 } satisfies LayoutWidget],
  }));
}

/** The record layout the viewer should see for this record (its record type's layout when it has one). */
export function useRecordLayout(meta: { id: string } | null | undefined, record: RecordRow | undefined) {
  const typeName = typeof record?.recordType === 'string' ? record.recordType : null;
  const types = useRecordTypes(meta?.id, !!typeName);
  const typeId = typeName ? types.data?.find((x) => x.apiName === typeName)?.id : undefined;
  return useResolvedLayout(meta?.id, typeId, !typeName || !types.isPending);
}

export type RecordTabsProps = {
  object: string;
  objectMeta: ObjectMetadata & { fields: FieldMetadata[] };
  recordId: string;
  record: RecordRow;
  layout: Layout | null | undefined;
  /** Panels stack every widget full width. */
  stacked?: boolean;
  value?: string | null;
  onValueChange?: (v: string) => void;
};

/** Tabs of the resolved layout (or the standard tabs), each rendered by the widget registry. */
export function RecordTabs({ object, objectMeta, recordId, record, layout, stacked, value, onValueChange }: RecordTabsProps) {
  const t = useTranslations('fields.tabs');
  const [local, setLocal] = useState<string | null>(null);
  const custom = !!layout?.tabs.length;
  const tabs = useMemo(() => (custom ? layout!.tabs : standardTabs((k) => t(k))), [custom, layout, t]);
  const ctx: WidgetContext = { object, objectMeta, recordId, record };
  // Objects without a saved layout get the designed workspace; saved layouts keep rendering through the widget grid.
  if (!custom) return <RecordWorkspace ctx={ctx} recordLabel={recordLabel(objectMeta, record, recordId.slice(0, 8))} stacked={stacked} layoutName={layout?.name ?? null} />;
  const current = value ?? local;
  const active = current && tabs.some((x) => x.id === current) ? current : tabs[0]!.id;
  return (
    <div className={stacked ? undefined : 'px-7 py-4 max-md:px-4 md:p-0'}>
    <Tabs
      value={active}
      onValueChange={(v) => { setLocal(v); onValueChange?.(v); }}
      items={tabs.map((tab) => ({ value: tab.id, label: tab.title, content: <WidgetGrid tab={stacked ? { ...tab, layoutMode: 'vertical' } : tab} ctx={ctx} /> }))}
    />
    </div>
  );
}

export const RecordTabsSkeleton = () => <Skeleton className="h-40 w-full" />;
