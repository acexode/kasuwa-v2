'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useRef, useState } from 'react';
import { RottingBadge } from '@/features/sales/rotting-badge';
import { Button, DropdownMenu, EmptyState, IconButton, Input, Tag, TAG_COLORS, type TagColor, MoreIcon, PlusIcon } from '@kasuwa/ui';
import type { FieldMetadata, RecordRow } from '@/lib/contracts';
import { useFormat } from '@/lib/preferences';
import { renderValue } from '@/features/objects/render-value';
import { EMPTY_GROUP, groupRows, groupValue } from './grouping';
import type { ColumnTotals } from './data';
import { dropPosition, numericValueOf, sortByPosition } from './kanban-math';
import type { ViewSettings } from './model';

export type KanbanViewProps = {
  fields: FieldMetadata[];
  settings: ViewSettings;
  rows: RecordRow[];
  /** Fields shown on each card besides the title (first visible columns). */
  cardFields: FieldMetadata[];
  titleField?: FieldMetadata;
  hidden?: string[];
  /** `position` is set when the board is ordered by record position and the card landed at a specific place in the column. */
  onMove: (row: RecordRow, field: string, value: string | null, position?: number) => void;
  /** Server-side per-column count and aggregate (over all matching records). Falls back to the loaded rows. */
  totals?: ColumnTotals;
  onOpenRecord: (row: RecordRow) => void;
  onEndReached?: () => void;
  loading?: boolean;
  /** Shows a "+ New" card at the foot of each column. Resolves true when the card was created (or handed to the form). */
  canCreate?: boolean;
  onCreateCard?: (field: string, value: string | null, title: string) => Promise<boolean>;
  /** Open the composer in the first column (the toolbar's "+ Create"); `onComposeClose` fires when it closes. */
  autoCompose?: boolean;
  onComposeClose?: () => void;
};

/** A new card with a focused title field. Enter saves into this column, Esc cancels. */
function NewCard({ onSubmit, onCancel }: { onSubmit: (title: string) => Promise<boolean>; onCancel: () => void }) {
  const t = useTranslations('views');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => ref.current?.focus(), []);
  const submit = async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    const ok = await onSubmit(text);
    setBusy(false);
    if (ok) onCancel();
  };
  return (
    <li className="rounded-md border border-primary bg-surface p-2 shadow-sm" data-testid="new-card">
      <Input
        ref={ref}
        aria-label={t('kanbanNewCardTitle')}
        placeholder={t('kanbanNewCardPlaceholder')}
        value={text}
        disabled={busy}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => { if (!text.trim() && !busy) onCancel(); }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { e.preventDefault(); void submit(); }
          else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onCancel(); }
        }}
      />
    </li>
  );
}

const asColor = (c?: string): TagColor => ((TAG_COLORS as string[]).includes(c ?? '') ? (c as TagColor) : 'gray');

export function KanbanView({ fields, settings, rows, cardFields, titleField, hidden, onMove, onOpenRecord, onEndReached, totals, canCreate, onCreateCard, autoCompose, onComposeClose }: KanbanViewProps) {
  const t = useTranslations('views');
  const fmt = useFormat();
  const groupField = fields.find((f) => f.apiName === settings.kanbanField);
  const [dragId, setDragId] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [composer, setComposer] = useState<string | null>(null);

  const groups = useMemo(
    () => groupRows(rows, groupField, { hideEmpty: settings.hideEmptyGroups, hidden }).map((g) => ({ ...g, rows: sortByPosition(g.rows) })),
    [rows, groupField, settings.hideEmptyGroups, hidden],
  );
  const firstKey = groups[0]?.key;
  useEffect(() => { if (autoCompose && firstKey !== undefined) setComposer((c) => c ?? firstKey); }, [autoCompose, firstKey]);
  const closeComposer = () => { setComposer(null); onComposeClose?.(); };
  const aggField = settings.kanbanAggregate?.field ? fields.find((f) => f.apiName === settings.kanbanAggregate!.field) : undefined;

  if (!groupField) return <EmptyState title={t('kanbanNeedsField')} description={t('kanbanNeedsFieldHint')} />;

  const drop = (key: string, beforeId: string | null = null) => {
    const row = rows.find((r) => r.id === dragId);
    setDragId(null);
    setOver(null);
    if (!row) return;
    const column = groups.find((g) => g.key === key)?.rows ?? [];
    const position = dropPosition(column, row.id, beforeId);
    const sameColumn = groupValue(key) === (row[groupField.apiName] ?? null);
    if (sameColumn) {
      // Reordering inside a column only makes sense when cards carry positions, and not when dropped where it already is.
      if (position === undefined || beforeId === row.id) return;
      const i = column.findIndex((r) => r.id === row.id);
      const neighbour = beforeId ? column.findIndex((r) => r.id === beforeId) : column.length;
      if (neighbour === i + 1) return;
    }
    if (position === undefined) onMove(row, groupField.apiName, groupValue(key));
    else onMove(row, groupField.apiName, groupValue(key), position);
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
    <div className="flex min-h-0 flex-1 gap-2 overflow-x-auto border-t border-divider px-4 py-3" role="list" aria-label={t('kanbanBoard')} onScroll={(e) => {
      const el = e.currentTarget;
      if (el.scrollWidth - el.scrollLeft - el.clientWidth < 200) onEndReached?.();
    }}>
      {groups.map((g) => {
        const server = totals?.get(g.key === EMPTY_GROUP ? null : g.key);
        const total = server ? server.total : columnTotal(g.rows);
        const count = server ? server.count : g.rows.length;
        return (
          <section
            key={g.key}
            role="listitem"
            aria-label={g.key === EMPTY_GROUP ? t('noValue') : g.label}
            data-testid={`column-${g.key}`}
            className={`flex w-[272px] shrink-0 flex-col rounded-card border px-1 transition-colors duration-[var(--k-dur-component)] ${over === g.key ? 'border-jade bg-jade-tint' : 'border-transparent'}`}
            onDragOver={(e) => { e.preventDefault(); setOver(g.key); }}
            onDragLeave={() => setOver((o) => (o === g.key ? null : o))}
            onDrop={(e) => { e.preventDefault(); drop(g.key); }}
          >
            <header className="flex flex-col gap-1 px-2 pt-1 pb-1.5">
              <span className="flex items-center gap-1.5 font-medium">
                {g.key === EMPTY_GROUP ? t('noValue') : <Tag color={asColor(g.color)}>{g.label}</Tag>}
                <span className="text-base font-normal text-slate tabular-nums">{count}</span>
                {canCreate && onCreateCard && <button type="button" aria-hidden tabIndex={-1} className="ml-auto grid size-7 place-items-center rounded-chip text-slate hover:bg-seg-track hover:text-ink" onClick={() => setComposer(g.key)}><PlusIcon size={14} /></button>}
              </span>
              {total !== null && aggField && (
                <span className="text-md font-semibold text-ink tabular-nums" data-testid={`total-${g.key}`}>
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
                  onDragOver={(e) => { if (dragId && dragId !== r.id) { e.preventDefault(); e.stopPropagation(); setOver(g.key); } }}
                  onDrop={(e) => { if (!dragId || dragId === r.id) return; e.preventDefault(); e.stopPropagation(); drop(g.key, r.id); }}
                  className={`group rounded-[10px] p-3 ${dragId === r.id ? 'border border-dashed border-ring-control bg-transparent [&>*]:invisible' : 'bg-surface shadow-[0_0_0_1px_var(--k-ring)] hover:shadow-[0_0_0_1px_var(--k-ring-control)]'}`}
                >
                  <div className="flex items-start justify-between gap-1">
                    <button type="button" className="min-w-0 truncate text-left text-md font-semibold hover:underline" onClick={() => onOpenRecord(r)}>
                      {titleField ? renderValue(titleField, r[titleField.apiName], fmt) : r.id}
                    </button>
                    {r.isRotting === true && <RottingBadge since={typeof r.rottingSince === 'string' ? r.rottingSince : null} />}
                    <DropdownMenu
                      align="end"
                      trigger={<IconButton label={t('moveCard')} variant="ghost" size="sm" className="opacity-0 focus:opacity-100 group-hover:opacity-100" icon={<MoreIcon size={14} />} />}
                      items={[
                        ...(g.rows.length > 1 && g.rows.some((x) => typeof x.position === 'number')
                          ? [
                              { label: t('moveTop'), disabled: g.rows[0]!.id === r.id, onSelect: () => { const p = dropPosition(g.rows, r.id, g.rows.find((x) => x.id !== r.id)!.id); if (p !== undefined) onMove(r, groupField.apiName, groupValue(g.key), p); } },
                              { label: t('moveBottom'), disabled: g.rows[g.rows.length - 1]!.id === r.id, onSelect: () => { const p = dropPosition(g.rows, r.id, null); if (p !== undefined) onMove(r, groupField.apiName, groupValue(g.key), p); } },
                            ]
                          : []),
                        ...groups.filter((x) => x.key !== g.key).map((x) => ({
                        label: t('moveTo', { column: x.key === EMPTY_GROUP ? t('noValue') : x.label }),
                        onSelect: () => onMove(r, groupField.apiName, groupValue(x.key)),
                      }))]}
                    />
                  </div>
                  <dl className="mt-1.5 flex flex-col gap-1 text-base text-slate-strong">
                    {cardFields.map((f) => (
                      <div key={f.id} className="flex gap-1.5 first:font-semibold first:text-ink"><dt className="sr-only">{f.label}</dt><dd className="truncate">{renderValue(f, r[f.apiName], fmt)}</dd></div>
                    ))}
                  </dl>
                </li>
              ))}
              {composer === g.key && onCreateCard && (
                <NewCard onSubmit={(title) => onCreateCard(groupField.apiName, groupValue(g.key), title)} onCancel={closeComposer} />
              )}
            </ul>
            {canCreate && onCreateCard && composer !== g.key && (
              <Button size="sm" variant="ghost" className="m-2 mt-0 justify-start" leftIcon={<PlusIcon size={14} />} onClick={() => setComposer(g.key)}>
                {t('kanbanAddCard')}
              </Button>
            )}
          </section>
        );
      })}
    </div>
  );
}
