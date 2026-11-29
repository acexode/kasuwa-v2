'use client';

import { EyeOff } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useCallback, useMemo, useState } from 'react';
import { Button, Checkbox, cn, DataGrid, DropdownMenu, EmptyState, IconButton, useDensityRowHeight, type GridColumn, type IconComponent, ArrowDownIcon, ArrowUpIcon, ChevronDownIcon, ChevronRightIcon, MoreIcon } from '@kasuwa/ui';
import type { FieldMetadata, RecordRow } from '@/lib/contracts';
import { isFieldEditable } from '@/features/fields/codec';
import { PlainChips } from '@/features/fields/chips';
import { FieldDisplay } from '@/features/fields/field-display';
import { FieldInput } from '@/features/fields/field-input';
import { EMPTY_GROUP, groupRows } from './grouping';
import { AGGREGATE_LABELS, aggregateOpsFor } from './aggregates';
import { InitialsDisc, PERSON_LIKE, SubLine, TitleTile } from './title-cell';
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
  /** The object's apiName: person-like objects get initials discs and the second title line. */
  object?: string;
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

function ColumnHeader({ field, state, setState, ariaSort, right }: { field: FieldMetadata; state: ViewState; setState: TableViewProps['setState']; ariaSort?: 'ascending' | 'descending'; right?: boolean }) {
  const t = useTranslations('views');
  const vf = state.fields.find((f) => f.fieldId === field.id);
  const sort = state.sorts.find((s) => s.field === field.apiName);
  const ops = aggregateOpsFor(field.type);
  return (
    <div className="flex w-full items-center gap-1" aria-sort={ariaSort}>
      <button type="button" className={cn('flex min-w-0 flex-1 items-center gap-1.5 truncate [letter-spacing:inherit] [text-transform:inherit]', right ? 'justify-end text-right' : 'text-left')} onClick={(e) => setState((s) => ({ ...s, sorts: cycleSort(s.sorts, field.apiName, e.shiftKey) }))} title={t('sortHint')}>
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

export function TableView({ fields, state, setState, rows, loading, onEndReached, selection, onSelectionChange, onOpenRecord, onPatch, ariaLabel, empty, onCreate, renderFooter, titleIcon: TitleIcon, object }: TableViewProps) {
  const t = useTranslations('views');
  const [editing, setEditing] = useState<{ rowId: string; fieldId: string } | null>(null);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const cols = useMemo(() => visibleFields(state, fields), [state, fields]);
  const densityRow = useDensityRowHeight();
  const personLike = !!object && PERSON_LIKE.has(object);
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

  // The record-index design draws every row's checkbox (unchecked = a quiet ring), so nothing is hidden until hover.
  const reveal = useCallback((_on: boolean) => 'flex shrink-0', []);

  const columns = useMemo<GridColumn<Item>[]>(() => {
    const dataCols = cols.map<GridColumn<Item>>(({ field, vf }, idx) => ({
      id: field.id,
      width: vf.width ?? (idx === 0 ? 300 : 180),
      resizable: true,
      ...(idx === 0 ? { divider: true, cellClassName: 'pl-4', headerClassName: 'pl-[68px]' } : {}),
      ...(idx === cols.length - 1 ? { cellClassName: 'pr-4', headerClassName: 'pr-4' } : {}),
      align: ['NUMBER', 'NUMERIC', 'CURRENCY', 'RATING'].includes(field.type) ? 'right' : 'left',
      footer: vf.aggregateOp && renderFooter ? renderFooter(field, vf.aggregateOp) : undefined,
      header: (
        <>
          {idx === 0 && (
            <span className={cn(reveal(allSelected), 'absolute top-1/2 left-4 -translate-y-1/2')}>
              <Checkbox look="table" aria-label={t('selectAll')} checked={allSelected} onCheckedChange={(c) => onSelectionChange(c === true ? new Set(allIds) : new Set())} />
            </span>
          )}
          <ColumnHeader right={['NUMBER', 'NUMERIC', 'CURRENCY', 'RATING'].includes(field.type)} field={field} state={state} setState={setState} ariaSort={state.sorts.find((s) => s.field === field.apiName)?.dir === 'asc' ? 'ascending' : state.sorts.find((s) => s.field === field.apiName)?.dir === 'desc' ? 'descending' : undefined} />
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
            <span className="flex min-w-0 items-center gap-3">
              <span className={cn(reveal(checked), 'w-10')} onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
                <Checkbox look="table" aria-label={t('selectRow')} checked={checked} onCheckedChange={(c) => toggle(r.id, c === true)} />
              </span>
              <button type="button" className="group/title flex min-w-0 max-w-full items-center gap-3 text-left" onClick={(e) => { e.stopPropagation(); onOpenRecord(r); }}>
                {personLike ? <InitialsDisc name={name} /> : object === 'opportunity' ? null : <TitleTile icon={TitleIcon} />}
                <span className="flex min-w-0 flex-col">
                  <span className="truncate text-base font-semibold text-ink group-hover/title:underline">{name || content}</span>
                  {object && <SubLine object={object} fields={fields} row={r} />}
                </span>
              </button>
            </span>
          );
        }
        return content;
      },
    }));
    return dataCols;
  }, [TitleIcon, personLike, object, cols, state, setState, selection, allSelected, allIds, editing, onPatch, onOpenRecord, onSelectionChange, toggle, t, renderFooter, reveal]);

  const widths = useMemo(() => Object.fromEntries(cols.map(({ field, vf }, i) => [field.id, vf.width ?? (i === 0 ? 300 : 180)])), [cols]);

  return (
    <PlainChips avatarOnly={object === 'opportunity'}>
    <DataGrid<Item>
      aria-label={ariaLabel}
      className="min-h-0 flex-1 [--k-cell-px:6px]"
      stretch
      rowHeight={densityRow + 9}
      headerHeight={densityRow <= 32 ? 33 : 37}
      columns={columns}
      rows={items}
      getRowId={(i) => (i.kind === 'row' ? i.row.id : `g:${i.key}`)}
      columnWidths={widths}
      onColumnResize={(id, w) => setState((s) => ({ ...s, fields: setFieldProp(s.fields, id, { width: Math.round(w) }) }))}
      onEndReached={onEndReached}
      showFooter={!!renderFooter && cols.some((c) => c.vf.aggregateOp)}
      loading={loading}
      rowClassName={(i) => (i.kind === 'group' ? 'bg-surface-sunken font-medium' : i.kind === 'row' && selection.has(i.row.id) ? '[&>div]:!bg-jade-tint' : undefined)}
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
