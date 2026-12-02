'use client';

import { userDateTimeFormat } from '@/lib/locale-defaults';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { Button, EmptyState, IconButton, Tabs, ChevronLeftIcon, ChevronRightIcon } from '@kasuwa/ui';
import type { FieldMetadata, RecordRow } from '@/lib/contracts';
import { useFormat } from '@/lib/preferences';
import { renderValue } from '@/features/objects/render-value';
import { addDays, eventsByDay, monthGrid, parseYmd, rescheduleValue, stepAnchor, visibleRange, weekDays, ymd, type CalendarLayout } from './grouping';
import type { ViewSettings } from './model';

export type CalendarViewProps = {
  fields: FieldMetadata[];
  settings: ViewSettings;
  rows: RecordRow[];
  titleField?: FieldMetadata;
  anchor: Date;
  onAnchorChange: (d: Date) => void;
  onLayoutChange: (l: CalendarLayout) => void;
  onReschedule: (row: RecordRow, patch: Record<string, unknown>) => void;
  onOpenRecord: (row: RecordRow) => void;
  weekStartsOn?: number;
};

export function CalendarView({ fields, settings, rows, titleField, anchor, onAnchorChange, onLayoutChange, onReschedule, onOpenRecord, weekStartsOn = 1 }: CalendarViewProps) {
  const t = useTranslations('views');
  const fmt = useFormat();
  const layout: CalendarLayout = settings.calendarLayout ?? 'month';
  const start = fields.find((f) => f.apiName === settings.calendarStartField);
  const [dragId, setDragId] = useState<string | null>(null);

  const events = useMemo(
    () => (start ? eventsByDay(rows, start.apiName, settings.calendarEndField, fmt.timeZone) : new Map<string, RecordRow[]>()),
    [rows, start, settings.calendarEndField, fmt.timeZone],
  );
  if (!start) return <EmptyState title={t('calendarNeedsField')} description={t('calendarNeedsFieldHint')} />;

  const days: Date[][] = layout === 'month' ? monthGrid(anchor, weekStartsOn) : layout === 'week' ? [weekDays(anchor, weekStartsOn)] : [[anchor]];
  const range = visibleRange(anchor, layout, weekStartsOn);
  const today = ymd(new Date());
  const title = userDateTimeFormat(fmt.locale, layout === 'month' ? { month: 'long', year: 'numeric' } : { dateStyle: 'long' }).format(layout === 'week' ? parseYmd(range.from) : anchor);

  const drop = (day: string) => {
    const row = rows.find((r) => r.id === dragId);
    setDragId(null);
    if (!row || !(start.type === 'DATE' || start.type === 'DATE_TIME')) return;
    const patch: Record<string, unknown> = { [start.apiName]: rescheduleValue(row[start.apiName], day, start.type) };
    // Keep the duration of multi-day events by shifting the end the same number of days.
    const endApi = settings.calendarEndField;
    const oldStart = typeof row[start.apiName] === 'string' ? String(row[start.apiName]).slice(0, 10) : null;
    if (endApi && oldStart && typeof row[endApi] === 'string') {
      const shift = Math.round((parseYmd(day).getTime() - parseYmd(oldStart).getTime()) / 86_400_000);
      const endField = fields.find((f) => f.apiName === endApi);
      if (endField && (endField.type === 'DATE' || endField.type === 'DATE_TIME')) patch[endApi] = rescheduleValue(row[endApi], ymd(addDays(parseYmd(String(row[endApi]).slice(0, 10)), shift)), endField.type);
    }
    onReschedule(row, patch);
  };

  const weekdayLabels = weekDays(anchor, weekStartsOn).map((d) => userDateTimeFormat(fmt.locale, { weekday: 'short' }).format(d));

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="calendar">
      <div className="flex items-center justify-between gap-2 border-b border-border p-2">
        <div className="flex items-center gap-1">
          <IconButton label={t('previous')} variant="ghost" size="sm" onClick={() => onAnchorChange(stepAnchor(anchor, layout, -1))} icon={<ChevronLeftIcon size={16} />} />
          <IconButton label={t('next')} variant="ghost" size="sm" onClick={() => onAnchorChange(stepAnchor(anchor, layout, 1))} icon={<ChevronRightIcon size={16} />} />
          <Button size="sm" variant="secondary" onClick={() => onAnchorChange(new Date())}>{t('today')}</Button>
          <h2 className="ml-2 text-md font-semibold" aria-live="polite">{title}</h2>
        </div>
        <Tabs
          value={layout}
          onValueChange={(v) => onLayoutChange(v as CalendarLayout)}
          items={(['day', 'week', 'month'] as const).map((l) => ({ value: l, label: t(`layout.${l}`) }))}
        />
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        {layout !== 'day' && (
          <div className="grid grid-cols-7 border-b border-border text-center text-sm text-fg-muted" aria-hidden>
            {weekdayLabels.map((l) => <div key={l} className="p-1">{l}</div>)}
          </div>
        )}
        <div className={layout === 'day' ? 'p-2' : 'grid grid-cols-7'} role="grid" aria-label={title}>
          {days.flat().map((d) => {
            const key = ymd(d);
            const list = events.get(key) ?? [];
            const out = layout === 'month' && d.getMonth() !== anchor.getMonth();
            return (
              <div
                key={key}
                role="gridcell"
                aria-label={key}
                data-testid={`day-${key}`}
                className={`min-h-24 border-b border-r border-border p-1 ${out ? 'bg-surface-muted/50 text-fg-subtle' : ''} ${layout === 'week' ? 'min-h-64' : ''}`}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => { e.preventDefault(); drop(key); }}
              >
                <div className={`mb-1 text-sm ${key === today ? 'inline-flex size-6 items-center justify-center rounded-full bg-primary text-primary-fg' : ''}`}>{d.getDate()}</div>
                <ul className="flex flex-col gap-1">
                  {list.map((r) => (
                    <li key={r.id} draggable data-testid={`event-${r.id}`} onDragStart={() => setDragId(r.id)} onDragEnd={() => setDragId(null)}>
                      <button type="button" data-record-id={r.id} className="w-full truncate rounded bg-primary-subtle px-1.5 py-0.5 text-left text-sm hover:bg-primary-subtle/70" onClick={() => onOpenRecord(r)}>
                        {titleField ? renderValue(titleField, r[titleField.apiName], fmt) : r.id}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
