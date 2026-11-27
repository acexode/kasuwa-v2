'use client';

import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, EyeOff, MoreHorizontal } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useCallback, useMemo, useState } from 'react';
import { Checkbox, DataGrid, DatePicker, DateTimePicker, DropdownMenu, EmptyState, IconButton, Input, MultiSelect, Select, type GridColumn } from '@kasuwa/ui';
import type { FieldMetadata, RecordRow } from '@/lib/contracts';
import { useFormat } from '@/lib/preferences';
import { renderValue } from '@/features/objects/render-value';
import { fromEditText, isEditable, toEditText } from './cell-edit';
import { EMPTY_GROUP, groupRows } from './grouping';
import { AGGREGATE_LABELS, aggregateOpsFor } from './aggregates';
import { cycleSort, setFieldProp, visibleFields, type ViewState } from './view-state';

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
  /** Content of a column's footer cell for its chosen aggregate (rendered under the column by the grid's footer row). */
  renderFooter?: (field: FieldMetadata, op: string) => React.ReactNode;
};

/** Inline editor for one cell. Enter or blur commits, Escape cancels. */
export function CellEditor({ field, value, onCommit, onCancel }: { field: FieldMetadata; value: unknown; onCommit: (v: unknown) => void; onCancel: () => void }) {
  const t = useTranslations('views');
  const [text, setText] = useState(() => toEditText(field, value));
  const [error, setError] = useState(false);
  const commitText = () => {
    const r = fromEditText(field, text, value);
    if (!r.ok) return setError(true);
    if (JSON.stringify(r.value) === JSON.stringify(value ?? null)) onCancel();
    else onCommit(r.value);
  };
  const key = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') { e.preventDefault(); commitText(); }
    if (e.key === 'Escape') { e.preventDefault(); onCancel(); }
  };
  const opts = (field.options ?? []).map((o) => ({ value: o.value, label: o.label }));
  switch (field.type) {
    case 'BOOLEAN':
      return <Checkbox aria-label={field.label} checked={Boolean(value)} onCheckedChange={(c) => onCommit(c === true)} />;
    case 'SELECT':
      return <Select aria-label={field.label} value={(value as string) ?? undefined} onValueChange={(v) => onCommit(v)} options={opts} placeholder={t('choose')} className="w-full" />;
    case 'MULTI_SELECT':
      return <MultiSelect aria-label={field.label} value={(value as string[]) ?? []} onValueChange={(v) => onCommit(v)} options={opts} className="w-full" />;
    case 'DATE':
      return <DatePicker value={(value as string) ?? null} onValueChange={(v) => onCommit(v)} />;
    case 'DATE_TIME':
      return <DateTimePicker value={(value as string) ?? null} onValueChange={(v: string | null) => onCommit(v)} />;
    default:
      return (
        <Input
          autoFocus
          aria-label={field.label}
          aria-invalid={error}
          className="h-7 w-full"
          value={text}
          onChange={(e) => { setText(e.target.value); setError(false); }}
          onKeyDown={key}
          onBlur={commitText}
        />
      );
  }
}

function ColumnHeader({ field, state, setState, ariaSort }: { field: FieldMetadata; state: ViewState; setState: TableViewProps['setState']; ariaSort?: 'ascending' | 'descending' }) {
  const t = useTranslations('views');
  const vf = state.fields.find((f) => f.fieldId === field.id);
  const sort = state.sorts.find((s) => s.field === field.apiName);
  const ops = aggregateOpsFor(field.type);
  return (
    <div className="flex w-full items-center gap-1" aria-sort={ariaSort}>
      <button type="button" className="flex min-w-0 flex-1 items-center gap-1 truncate text-left font-medium" onClick={(e) => setState((s) => ({ ...s, sorts: cycleSort(s.sorts, field.apiName, e.shiftKey) }))} title={t('sortHint')}>
        <span className="truncate">{field.label}</span>
        {sort && (sort.dir === 'asc' ? <ArrowUp size={12} aria-label={t('ascending')} /> : <ArrowDown size={12} aria-label={t('descending')} />)}
      </button>
      <DropdownMenu
        align="end"
        trigger={<IconButton label={t('columnMenu', { field: field.label })} variant="ghost" size="sm" icon={<MoreHorizontal size={14} />} />}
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

export function TableView({ fields, state, setState, rows, loading, onEndReached, selection, onSelectionChange, onOpenRecord, onPatch, ariaLabel, empty, renderFooter }: TableViewProps) {
  const t = useTranslations('views');
  const fmt = useFormat();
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

  const columns = useMemo<GridColumn<Item>[]>(() => {
    const select: GridColumn<Item> = {
      id: '__select', width: 44, minWidth: 44, resizable: false,
      header: <Checkbox aria-label={t('selectAll')} checked={allSelected} onCheckedChange={(c) => onSelectionChange(c === true ? new Set(allIds) : new Set())} />,
      cell: ({ row }) => row.kind === 'row'
        ? <Checkbox aria-label={t('selectRow')} checked={selection.has(row.row.id)} onCheckedChange={(c) => toggle(row.row.id, c === true)} />
        : null,
    };
    const dataCols = cols.map<GridColumn<Item>>(({ field, vf }, idx) => ({
      id: field.id,
      width: vf.width ?? 180,
      resizable: true,
      align: ['NUMBER', 'NUMERIC', 'CURRENCY', 'RATING'].includes(field.type) ? 'right' : 'left',
      footer: vf.aggregateOp && renderFooter ? renderFooter(field, vf.aggregateOp) : undefined,
      header: <ColumnHeader field={field} state={state} setState={setState} ariaSort={state.sorts.find((s) => s.field === field.apiName)?.dir === 'asc' ? 'ascending' : state.sorts.find((s) => s.field === field.apiName)?.dir === 'desc' ? 'descending' : undefined} />,
      cell: ({ row }) => {
        if (row.kind === 'group') {
          if (idx !== 0) return null;
          return (
            <button type="button" className="flex items-center gap-1 font-medium" aria-expanded={!row.collapsed} onClick={() => setCollapsed((c) => { const n = new Set(c); if (n.has(row.key)) n.delete(row.key); else n.add(row.key); return n; })}>
              {row.collapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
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
        // The first column opens the record, like a link.
        const content = renderValue(field, r[field.apiName], fmt);
        return idx === 0 ? <button type="button" className="max-w-full truncate text-left font-medium hover:underline" onClick={(e) => { e.stopPropagation(); onOpenRecord(r); }}>{content}</button> : content;
      },
    }));
    return [select, ...dataCols];
  }, [cols, state, setState, selection, allSelected, allIds, editing, fmt, onPatch, onOpenRecord, onSelectionChange, toggle, t, renderFooter]);

  const widths = useMemo(() => Object.fromEntries(cols.map(({ field, vf }) => [field.id, vf.width ?? 180])), [cols]);

  return (
    <DataGrid<Item>
      aria-label={ariaLabel}
      className="min-h-0 flex-1"
      columns={columns}
      rowHeight={state.settings.compact ? 26 : 32}
      rows={items}
      getRowId={(i) => (i.kind === 'row' ? i.row.id : `g:${i.key}`)}
      columnWidths={widths}
      onColumnResize={(id, w) => setState((s) => ({ ...s, fields: setFieldProp(s.fields, id, { width: Math.round(w) }) }))}
      onEndReached={onEndReached}
      showFooter={!!renderFooter && cols.some((c) => c.vf.aggregateOp)}
      loading={loading}
      rowClassName={(i) => (i.kind === 'group' ? 'bg-surface-muted font-medium' : i.kind === 'row' && selection.has(i.row.id) ? 'bg-primary-subtle' : undefined)}
      onCellActivate={(_p, item, column) => {
        if (item.kind !== 'row') return;
        const f = cols.find((c) => c.field.id === column.id)?.field;
        if (f && isEditable(f)) setEditing({ rowId: item.row.id, fieldId: f.id });
        else onOpenRecord(item.row);
      }}
      empty={empty ?? <EmptyState title={t('empty')} description={t('emptyHint')} />}
    />
  );
}
