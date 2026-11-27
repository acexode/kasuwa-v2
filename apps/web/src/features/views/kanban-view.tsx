'use client';

import { MoreHorizontal } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { Badge, DropdownMenu, EmptyState, IconButton, Tag, TAG_COLORS, type TagColor } from '@kasuwa/ui';
import type { FieldMetadata, RecordRow } from '@/lib/contracts';
import { useFormat } from '@/lib/preferences';
import { renderValue } from '@/features/objects/render-value';
import { EMPTY_GROUP, groupRows, groupValue } from './grouping';
import { numericValueOf } from './kanban-math';
import type { ViewSettings } from './model';

export type KanbanViewProps = {
  fields: FieldMetadata[];
  settings: ViewSettings;
  rows: RecordRow[];
  /** Fields shown on each card besides the title (first visible columns). */
  cardFields: FieldMetadata[];
  titleField?: FieldMetadata;
  hidden?: string[];
  onMove: (row: RecordRow, field: string, value: string | null) => void;
  onOpenRecord: (row: RecordRow) => void;
  onEndReached?: () => void;
  loading?: boolean;
};

const asColor = (c?: string): TagColor => ((TAG_COLORS as string[]).includes(c ?? '') ? (c as TagColor) : 'gray');

export function KanbanView({ fields, settings, rows, cardFields, titleField, hidden, onMove, onOpenRecord, onEndReached }: KanbanViewProps) {
  const t = useTranslations('views');
  const fmt = useFormat();
  const groupField = fields.find((f) => f.apiName === settings.kanbanField);
  const [dragId, setDragId] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);

  const groups = useMemo(() => groupRows(rows, groupField, { hideEmpty: settings.hideEmptyGroups, hidden }), [rows, groupField, settings.hideEmptyGroups, hidden]);
  const aggField = settings.kanbanAggregate?.field ? fields.find((f) => f.apiName === settings.kanbanAggregate!.field) : undefined;

  if (!groupField) return <EmptyState title={t('kanbanNeedsField')} description={t('kanbanNeedsFieldHint')} />;

  const drop = (key: string) => {
    const row = rows.find((r) => r.id === dragId);
    setDragId(null);
    setOver(null);
    if (row && groupValue(key) !== (row[groupField.apiName] ?? null)) onMove(row, groupField.apiName, groupValue(key));
  };

  const columnTotal = (rs: RecordRow[]) => {
    const agg = settings.kanbanAggregate;
    if (!agg || !aggField) return null;
    const nums = rs.map((r) => numericValueOf(r[aggField.apiName])).filter((n): n is number => n !== null);
    if (agg.op === 'sum') return nums.reduce((a, b) => a + b, 0);
    if (agg.op === 'avg') return nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : null;
    if (agg.op === 'min') return nums.length ? Math.min(...nums) : null;
    if (agg.op === 'max') return nums.length ? Math.max(...nums) : null;
    return null;
  };

  return (
    <div className="flex min-h-0 flex-1 gap-3 overflow-x-auto p-3" role="list" aria-label={t('kanbanBoard')} onScroll={(e) => {
      const el = e.currentTarget;
      if (el.scrollWidth - el.scrollLeft - el.clientWidth < 200) onEndReached?.();
    }}>
      {groups.map((g) => {
        const total = columnTotal(g.rows);
        return (
          <section
            key={g.key}
            role="listitem"
            aria-label={g.key === EMPTY_GROUP ? t('noValue') : g.label}
            data-testid={`column-${g.key}`}
            className={`flex w-72 shrink-0 flex-col rounded-lg border bg-surface-muted/50 ${over === g.key ? 'border-primary' : 'border-border'}`}
            onDragOver={(e) => { e.preventDefault(); setOver(g.key); }}
            onDragLeave={() => setOver((o) => (o === g.key ? null : o))}
            onDrop={(e) => { e.preventDefault(); drop(g.key); }}
          >
            <header className="flex items-center justify-between gap-2 border-b border-border p-2">
              <span className="flex items-center gap-1.5 font-medium">
                {g.key === EMPTY_GROUP ? t('noValue') : <Tag color={asColor(g.color)}>{g.label}</Tag>}
                <Badge>{g.rows.length}</Badge>
              </span>
              {total !== null && aggField && (
                <span className="text-sm text-fg-muted" data-testid={`total-${g.key}`}>
                  {aggField.type === 'CURRENCY' ? fmt.money({ amountMinor: String(Math.round(total)), currencyCode: fmt.currency }) : fmt.number(total)}
                </span>
              )}
            </header>
            <ul className="flex min-h-12 flex-1 flex-col gap-2 overflow-y-auto p-2">
              {g.rows.map((r) => (
                <li
                  key={r.id}
                  draggable
                  data-testid={`card-${r.id}`}
                  onDragStart={(e) => { setDragId(r.id); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', r.id); }}
                  onDragEnd={() => { setDragId(null); setOver(null); }}
                  className={`group rounded-md border border-border bg-surface p-2 shadow-sm ${dragId === r.id ? 'opacity-50' : ''}`}
                >
                  <div className="flex items-start justify-between gap-1">
                    <button type="button" className="min-w-0 truncate text-left font-medium hover:underline" onClick={() => onOpenRecord(r)}>
                      {titleField ? renderValue(titleField, r[titleField.apiName], fmt) : r.id}
                    </button>
                    <DropdownMenu
                      align="end"
                      trigger={<IconButton label={t('moveCard')} variant="ghost" size="sm" className="opacity-0 focus:opacity-100 group-hover:opacity-100" icon={<MoreHorizontal size={14} />} />}
                      items={groups.filter((x) => x.key !== g.key).map((x) => ({
                        label: t('moveTo', { column: x.key === EMPTY_GROUP ? t('noValue') : x.label }),
                        onSelect: () => onMove(r, groupField.apiName, groupValue(x.key)),
                      }))}
                    />
                  </div>
                  <dl className="mt-1 flex flex-col gap-0.5 text-sm text-fg-muted">
                    {cardFields.map((f) => (
                      <div key={f.id} className="flex gap-1.5"><dt className="sr-only">{f.label}</dt><dd className="truncate">{renderValue(f, r[f.apiName], fmt)}</dd></div>
                    ))}
                  </dl>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
