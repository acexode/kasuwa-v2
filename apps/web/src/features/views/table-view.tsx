'use client';

import { EyeOff } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useCallback, useMemo, useState } from 'react';
import { Avatar, Button, Checkbox, cn, DataGrid, DropdownMenu, EmptyState, IconButton, type GridColumn, type IconComponent, ArrowDownIcon, ArrowUpIcon, ChevronDownIcon, ChevronRightIcon, MoreIcon } from '@kasuwa/ui';
import type { FieldMetadata, RecordRow } from '@/lib/contracts';
import { isFieldEditable } from '@/features/fields/codec';
import { PlainChips } from '@/features/fields/chips';
import { FieldDisplay } from '@/features/fields/field-display';
import { fieldIcon } from '@/features/fields/field-icons';
import { FieldInput } from '@/features/fields/field-input';
import { EMPTY_GROUP, groupRows } from './grouping';
import { AGGREGATE_LABELS, aggregateOpsFor } from './aggregates';
import { cycleSort, setFieldProp, visibleFields, type ViewState } from './view-state';

/** Plain text of a title cell (text or full name) for the chip. */
function titleText(field: FieldMetadata, v: unknown): string {
  if (v && typeof v === 'object') return [(v as { firstName?: string }).firstName, (v as { lastName?: string }).lastName].filter(Boolean).join(' ');
  return typeof v === 'string' || typeof v === 'number' ? String(v) : '';
}

type Item = { kind: 'row'; row: RecordRow } | { kind: 'group'; key: string; label: string; count: number; collapsed: boolean };

export type TableViewProps = {
  fields: FieldMetadata[];
  state: ViewState;
  setState: (fn: (s: ViewState) => ViewState) => void;
  rows: RecordRow[];
  loading?: boolean;
  onEndReached?: () => void;
  selection: ReadonlySet<string>;
  onSelectionChange: (next: Set<string>) => void;
  onOpenRecord: (row: RecordRow) => void;
  onPatch: (row: RecordRow, patch: Record<string, unknown>) => void;
  ariaLabel: string;
  empty?: React.ReactNode;
  /** The object's icon, drawn in the title cell's chip. */
  titleIcon?: IconComponent;
  /** Shows a "+ Add record" call to action in the default empty state. */
  onCreate?: () => void;
  /** Content of a column's footer cell for its chosen aggregate (rendered under the column by the grid's footer row). */
  renderFooter?: (field: FieldMetadata, op: string) => React.ReactNode;
};

/** Inline editor for one cell: the shared per-type input; it commits on Enter, blur or pick, and Escape cancels. */
export function CellEditor({ field, value, onCommit, onCancel }: { field: FieldMetadata; value: unknown; onCommit: (v: unknown) => void; onCancel: () => void }) {
  return (
    <div className="w-full" onClick={(e) => e.stopPropagation()}>
      <FieldInput
        field={field}
        value={value}
        onCancel={onCancel}
        onCommit={(v) => (JSON.stringify(v ?? null) === JSON.stringify(value ?? null) ? onCancel() : onCommit(v))}
      />
    </div>
  );
}

function ColumnHeader({ field, state, setState, ariaSort }: { field: FieldMetadata; state: ViewState; setState: TableViewProps['setState']; ariaSort?: 'ascending' | 'descending' }) {
  const t = useTranslations('views');
  const vf = state.fields.find((f) => f.fieldId === field.id);
  const sort = state.sorts.find((s) => s.field === field.apiName);
  const ops = aggregateOpsFor(field.type);
  const TypeIcon = fieldIcon(field.type);
  return (
    <div className="flex w-full items-center gap-1" aria-sort={ariaSort}>
      <button type="button" className="flex min-w-0 flex-1 items-center gap-1.5 truncate text-left [letter-spacing:inherit] [text-transform:inherit]" onClick={(e) => setState((s) => ({ ...s, sorts: cycleSort(s.sorts, field.apiName, e.shiftKey) }))} title={t('sortHint')}>
        <TypeIcon size={13} aria-hidden className="shrink-0 text-fg-subtle" />
        <span className="truncate">{field.label}</span>
        {sort && (sort.dir === 'asc' ? <ArrowUpIcon size={12} aria-label={t('ascending')} /> : <ArrowDownIcon size={12} aria-label={t('descending')} />)}
      </button>
      <DropdownMenu
        align="end"
        // The design's headers are plain labels; the menu appears on hover or keyboard focus.
        trigger={<IconButton label={t('columnMenu', { field: field.label })} variant="ghost" size="sm" className="opacity-0 group-hover/th:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100" icon={<MoreIcon size={14} />} />}
        items={[
          { label: t('sortAsc'), onSelect: () => setState((s) => ({ ...s, sorts: [{ field: field.apiName, dir: 'asc' }] })) },
          { label: t('sortDesc'), onSelect: () => setState((s) => ({ ...s, sorts: [{ field: field.apiName, dir: 'desc' }] })) },
          { type: 'separator' },
          { label: t('groupBy'), onSelect: () => setState((s) => ({ ...s, groupBy: [{ field: field.apiName }] })) },
          { type: 'separator' },
          { type: 'label', label: t('aggregate') },
          { label: t('aggregateNone'), onSelect: () => setState((s) => ({ ...s, fields: setFieldProp(s.fields, field.id, { aggregateOp: null }) })) },
          ...ops.map((op) => ({ label: `${AGGREGATE_LABELS[op]}${vf?.aggregateOp === op ? ' ✓' : ''}`, onSelect: () => setState((s) => ({ ...s, fields: setFieldProp(s.fields, field.id, { aggregateOp: op }) })) })),
          { type: 'separator' },
          { label: t('hideColumn'), icon: <EyeOff size={14} />, onSelect: () => setState((s) => ({ ...s, fields: setFieldProp(s.fields, field.id, { isVisible: false }) })) },
        ]}
      />
    </div>
  );
}

export function TableView({ fields, state, setState, rows, loading, onEndReached, selection, onSelectionChange, onOpenRecord, onPatch, ariaLabel, empty, onCreate, renderFooter, titleIcon: TitleIcon }: TableViewProps) {
  const t = useTranslations('views');
  const [editing, setEditing] = useState<{ rowId: string; fieldId: string } | null>(null);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const cols = useMemo(() => visibleFields(state, fields), [state, fields]);
  const groupField = state.groupBy[0] ? fields.find((f) => f.apiName === state.groupBy[0]!.field) : undefined;

  const items = useMemo<Item[]>(() => {
    if (!groupField) return rows.map((row) => ({ kind: 'row', row }));
    const out: Item[] = [];
    for (const g of groupRows(rows, groupField, { hideEmpty: true, hidden: state.groupBy[0]?.hidden, order: state.groupBy[0]?.order })) {
      const isCollapsed = collapsed.has(g.key);
      out.push({ kind: 'group', key: g.key, label: g.key === EMPTY_GROUP ? t('noValue') : g.label, count: g.rows.length, collapsed: isCollapsed });
      if (!isCollapsed) for (const row of g.rows) out.push({ kind: 'row', row });
    }
    return out;
  }, [rows, groupField, collapsed, state.groupBy, t]);

  const allIds = useMemo(() => rows.map((r) => r.id), [rows]);
  const allSelected = allIds.length > 0 && allIds.every((id) => selection.has(id));
  const toggle = useCallback((id: string, on: boolean) => {
    const next = new Set(selection);
    if (on) next.add(id);
    else next.delete(id);
    onSelectionChange(next);
  }, [selection, onSelectionChange]);

  const anySelected = selection.size > 0;
  // Checkboxes live in the title cell's left gutter and stay hidden until hover, focus or an active selection (record-index design).
  const reveal = useCallback((on: boolean) => cn('flex shrink-0', !anySelected && !on && 'opacity-0 group-hover:opacity-100 group-hover/th:opacity-100 focus-within:opacity-100'), [anySelected]);

  const columns = useMemo<GridColumn<Item>[]>(() => {
    const dataCols = cols.map<GridColumn<Item>>(({ field, vf }, idx) => ({
      id: field.id,
      width: vf.width ?? (idx === 0 ? 300 : 180),
      resizable: true,
      ...(idx === 0 ? { divider: true, cellClassName: 'pl-3.5', headerClassName: 'pl-10' } : {}),
      align: ['NUMBER', 'NUMERIC', 'CURRENCY', 'RATING'].includes(field.type) ? 'right' : 'left',
      footer: vf.aggregateOp && renderFooter ? renderFooter(field, vf.aggregateOp) : undefined,
      header: (
        <>
          {idx === 0 && (
            <span className={cn(reveal(allSelected), 'absolute top-1/2 left-3.5 -translate-y-1/2')}>
              <Checkbox aria-label={t('selectAll')} checked={allSelected} onCheckedChange={(c) => onSelectionChange(c === true ? new Set(allIds) : new Set())} />
            </span>
          )}
          <ColumnHeader field={field} state={state} setState={setState} ariaSort={state.sorts.find((s) => s.field === field.apiName)?.dir === 'asc' ? 'ascending' : state.sorts.find((s) => s.field === field.apiName)?.dir === 'desc' ? 'descending' : undefined} />
        </>
      ),
      cell: ({ row }) => {
        if (row.kind === 'group') {
          if (idx !== 0) return null;
          return (
            <button type="button" className="flex items-center gap-1 font-medium" aria-expanded={!row.collapsed} onClick={() => setCollapsed((c) => { const n = new Set(c); if (n.has(row.key)) n.delete(row.key); else n.add(row.key); return n; })}>
              {row.collapsed ? <ChevronRightIcon size={14} /> : <ChevronDownIcon size={14} />}
              {row.label} <span className="text-fg-muted">({row.count})</span>
            </button>
          );
        }
        const r = row.row;
        if (editing && editing.rowId === r.id && editing.fieldId === field.id) {
          return (
            <CellEditor
              field={field}
              value={r[field.apiName]}
              onCancel={() => setEditing(null)}
              onCommit={(v) => { setEditing(null); onPatch(r, { [field.apiName]: v }); }}
            />
          );
        }
        const content = <FieldDisplay field={field} value={r[field.apiName]} mode="compact" />;
        // The first column is the record title: a chip that opens the record.
        if (idx === 0) {
          const name = titleText(field, r[field.apiName]);
          const checked = selection.has(r.id);
          return (
            <span className="flex min-w-0 items-center gap-2.5">
            <span className={reveal(checked)} onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
              <Checkbox aria-label={t('selectRow')} checked={checked} onCheckedChange={(c) => toggle(r.id, c === true)} />
            </span>
            <button type="button" className="inline-flex min-w-0 max-w-full items-center gap-1.5 text-left font-medium hover:underline" onClick={(e) => { e.stopPropagation(); onOpenRecord(r); }}>
              <span aria-hidden className="flex size-5 shrink-0 items-center justify-center rounded-[5px] bg-surface-sunken text-fg-muted shadow-[inset_0_0_0_1px_var(--k-ring-control)]">
                {TitleIcon ? <TitleIcon size={12} /> : <Avatar name={name || '?'} size="xs" />}
              </span>
              <span className="truncate">{name || content}</span>
            </button>
            </span>
          );
        }
        return content;
      },
    }));
    return dataCols;
  }, [TitleIcon, cols, state, setState, selection, allSelected, allIds, editing, onPatch, onOpenRecord, onSelectionChange, toggle, t, renderFooter, reveal]);

  const widths = useMemo(() => Object.fromEntries(cols.map(({ field, vf }, i) => [field.id, vf.width ?? (i === 0 ? 300 : 180)])), [cols]);

  return (
    <PlainChips>
    <DataGrid<Item>
      aria-label={ariaLabel}
      className="min-h-0 flex-1"
      columns={columns}
      rows={items}
      getRowId={(i) => (i.kind === 'row' ? i.row.id : `g:${i.key}`)}
      columnWidths={widths}
      onColumnResize={(id, w) => setState((s) => ({ ...s, fields: setFieldProp(s.fields, id, { width: Math.round(w) }) }))}
      onEndReached={onEndReached}
      showFooter={!!renderFooter && cols.some((c) => c.vf.aggregateOp)}
      loading={loading}
      rowClassName={(i) => (i.kind === 'group' ? 'bg-surface-sunken font-medium' : i.kind === 'row' && selection.has(i.row.id) ? 'bg-primary-subtle' : undefined)}
      onCellActivate={(_p, item, column) => {
        if (item.kind !== 'row') return;
        const f = cols.find((c) => c.field.id === column.id)?.field;
        if (f && isFieldEditable(f)) setEditing({ rowId: item.row.id, fieldId: f.id });
        else onOpenRecord(item.row);
      }}
      empty={empty ?? <EmptyState title={t('empty')} description={t('emptyHint')} action={onCreate ? <Button size="sm" onClick={onCreate}>{t('addRecord')}</Button> : undefined} />}
    />
    </PlainChips>
  );
}
