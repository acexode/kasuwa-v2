'use client';

import { useVirtualizer } from '@tanstack/react-virtual';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { cn } from '../lib/cn';

/**
 * DataGrid: a plain virtualised grid with no CRM logic. S2 builds the record table on top of it.
 *
 * Extension points:
 *  - `columns[i].cell` / `.header`: render slots (the only place CRM-specific UI should live).
 *  - `columns[i].width/minWidth/resizable/sticky`: layout; pass `columnWidths` + `onColumnResize` to persist widths.
 *  - `activeCell` / `onActiveCellChange`: controlled keyboard cursor (or leave uncontrolled).
 *  - `onCellActivate`: Enter / double-click on a cell (start editing, open record).
 *  - `onEndReached`: fires when scrolled near the bottom (infinite scroll with cursor pagination).
 *  - `rowClassName`, `renderOverlay`: row-level styling and extra content (e.g. selection bars).
 * The first column is sticky unless `stickyFirstColumn={false}`. Rows have a fixed height (virtualisation).
 */
export type GridCellContext<T> = { row: T; rowIndex: number; column: GridColumn<T>; isActive: boolean };

export type GridColumn<T> = {
  id: string;
  header: ReactNode;
  /** Plain-text name used for the resize handle's accessible label; falls back to the header text, then the id. */
  label?: string;
  cell: (ctx: GridCellContext<T>) => ReactNode;
  width?: number;
  minWidth?: number;
  resizable?: boolean;
  align?: 'left' | 'right';
  /** Footer cell (aggregates). Rendered under the column when the grid has `showFooter`. */
  footer?: ReactNode;
  /** Skip the active-cell outline, e.g. for the row-selection column, whose checkbox has its own focus ring. */
  hideActiveOutline?: boolean;
  /** Full-height rule on the column's right edge (the frozen title column). Other columns get a short header tick. */
  divider?: boolean;
  /** Extra classes for this column's body and header cells (e.g. a wider left gutter). */
  cellClassName?: string;
  headerClassName?: string;
};

export type GridPosition = { row: number; col: number };

export type DataGridProps<T> = {
  columns: GridColumn<T>[];
  rows: T[];
  getRowId: (row: T) => string;
  rowHeight?: number;
  headerHeight?: number;
  stickyFirstColumn?: boolean;
  columnWidths?: Record<string, number>;
  onColumnResize?: (columnId: string, width: number) => void;
  activeCell?: GridPosition | null;
  onActiveCellChange?: (pos: GridPosition) => void;
  onCellActivate?: (pos: GridPosition, row: T, column: GridColumn<T>) => void;
  onRowClick?: (row: T) => void;
  onEndReached?: () => void;
  rowClassName?: (row: T, index: number) => string | undefined;
  /** Shown instead of rows when `rows` is empty and not loading. */
  empty?: ReactNode;
  /** Skeleton rows are the caller's job: pass `loading` rows via `rows` or render in `empty`. */
  loading?: boolean;
  /** Renders a sticky footer row; each column's `footer` slot lands directly under that column. */
  showFooter?: boolean;
  footerHeight?: number;
  /** Grow the columns proportionally to fill the viewport when their widths add up to less than it. */
  stretch?: boolean;
  className?: string;
  'aria-label': string;
};

/** Row height from the active density token (`--k-row-h`); 32 where tokens are not loaded (tests, SSR). Follows `data-density` changes. */
export function useDensityRowHeight(): number {
  const read = () => {
    if (typeof document === 'undefined') return 32;
    const n = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--k-row-h'));
    return Number.isFinite(n) && n > 0 ? n : 32;
  };
  const [h, setH] = useState(32);
  useEffect(() => {
    setH(read());
    const mo = new MutationObserver(() => setH(read()));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-density'] });
    return () => mo.disconnect();
  }, []);
  return h;
}

const DEFAULT_W = 160;
const DEFAULT_MIN = 60;

export function DataGrid<T>({
  columns, rows, getRowId, rowHeight: rowHeightProp, headerHeight: headerHeightProp, stickyFirstColumn = true, columnWidths, onColumnResize,
  activeCell, onActiveCellChange, onCellActivate, onRowClick, onEndReached, rowClassName, empty, loading, showFooter, footerHeight = 32, stretch, className, ...aria
}: DataGridProps<T>) {
  const densityRow = useDensityRowHeight();
  const rowHeight = rowHeightProp ?? densityRow;
  // Header is 36 from the default density up (record-table design), 32 when compact.
  const headerHeight = headerHeightProp ?? (densityRow <= 32 ? 32 : 36);
  const scrollRef = useRef<HTMLDivElement>(null);
  // The empty state centres on the visible width, not on the (wider) scrolling table.
  const [viewW, setViewW] = useState<number | null>(null);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => setViewW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const [scrolled, setScrolled] = useState(false);
  const gid = useId();
  const [localWidths, setLocalWidths] = useState<Record<string, number>>({});
  const [localActive, setLocalActive] = useState<GridPosition | null>(null);
  const active = activeCell !== undefined ? activeCell : localActive;
  const setActive = useCallback(
    (p: GridPosition) => {
      setLocalActive(p);
      onActiveCellChange?.(p);
    },
    [onActiveCellChange],
  );

  const widthOf = useCallback(
    (c: GridColumn<T>) => Math.max(c.minWidth ?? DEFAULT_MIN, columnWidths?.[c.id] ?? localWidths[c.id] ?? c.width ?? DEFAULT_W),
    [columnWidths, localWidths],
  );
  const baseWidths = useMemo(() => columns.map(widthOf), [columns, widthOf]);
  const baseTotal = baseWidths.reduce((a, b) => a + b, 0);
  const widths = useMemo(() => {
    if (!stretch || !viewW || baseTotal >= viewW || !baseTotal) return baseWidths;
    // Only columns the user has not resized by hand grow; the title keeps its share.
    const k = viewW / baseTotal;
    return baseWidths.map((w) => Math.floor(w * k));
  }, [baseWidths, baseTotal, stretch, viewW]);
  const offsets = useMemo(() => {
    let x = 0;
    return widths.map((w) => ((x += w), x - w));
  }, [widths]);
  const totalWidth = widths.reduce((a, b) => a + b, 0);
  const stickyCount = stickyFirstColumn && columns.length ? 1 : 0;

  const rowV = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowHeight,
    overscan: 8,
    initialRect: { width: 1000, height: 600 },
  });
  // The virtualizer caches sizes; re-measure when the density changes the row height.
  useEffect(() => { rowV.measure(); }, [rowHeight, rowV]);
  const colV = useVirtualizer({
    horizontal: true,
    count: Math.max(0, columns.length - stickyCount),
    getScrollElement: () => scrollRef.current,
    estimateSize: (i) => widths[i + stickyCount] ?? DEFAULT_W,
    overscan: 2,
    initialRect: { width: 1000, height: 600 },
  });
  useEffect(() => colV.measure(), [widths, colV]);

  const vRows = rowV.getVirtualItems();
  const lastVisible = vRows[vRows.length - 1]?.index ?? -1;
  const endFired = useRef(-1);
  useEffect(() => {
    if (rows.length && lastVisible >= rows.length - 5 && endFired.current !== rows.length) {
      endFired.current = rows.length;
      onEndReached?.();
    }
  }, [lastVisible, rows.length, onEndReached]);

  const startResize = (col: GridColumn<T>, i: number) => (e: PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startW = widths[i]!;
    const move = (ev: globalThis.PointerEvent) => {
      const w = Math.max(col.minWidth ?? DEFAULT_MIN, startW + ev.clientX - startX);
      setLocalWidths((s) => ({ ...s, [col.id]: w }));
    };
    const up = (ev: globalThis.PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      onColumnResize?.(col.id, Math.max(col.minWidth ?? DEFAULT_MIN, startW + ev.clientX - startX));
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const resizeByKey = (col: GridColumn<T>, i: number) => (e: KeyboardEvent) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const w = Math.max(col.minWidth ?? DEFAULT_MIN, widths[i]! + (e.key === 'ArrowRight' ? 10 : -10));
    setLocalWidths((s) => ({ ...s, [col.id]: w }));
    onColumnResize?.(col.id, w);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!rows.length || !columns.length) return;
    const cur = active ?? { row: 0, col: 0 };
    const page = Math.max(1, Math.floor((scrollRef.current?.clientHeight ?? 320) / rowHeight) - 1);
    let { row, col } = cur;
    switch (e.key) {
      case 'ArrowDown': row++; break;
      case 'ArrowUp': row--; break;
      case 'ArrowRight': col++; break;
      case 'ArrowLeft': col--; break;
      case 'PageDown': row += page; break;
      case 'PageUp': row -= page; break;
      case 'Home': if (e.ctrlKey || e.metaKey) row = 0; col = 0; break;
      case 'End': if (e.ctrlKey || e.metaKey) row = rows.length - 1; col = columns.length - 1; break;
      case 'Enter': {
        if (!active) break;
        e.preventDefault();
        onCellActivate?.(cur, rows[cur.row]!, columns[cur.col]!);
        return;
      }
      default: return;
    }
    e.preventDefault();
    row = Math.max(0, Math.min(rows.length - 1, row));
    col = Math.max(0, Math.min(columns.length - 1, col));
    setActive({ row, col });
    rowV.scrollToIndex(row);
    if (col >= stickyCount) colV.scrollToIndex(col - stickyCount);
  };

  const cellId = (r: number, c: number) => `${gid}-r${r}c${c}`;
  const bodyHeight = rowV.getTotalSize();

  const renderCell = (row: T, r: number, c: number, style: React.CSSProperties, sticky: boolean) => {
    const col = columns[c]!;
    const isActive = active?.row === r && active.col === c;
    return (
      <div
        key={col.id}
        id={cellId(r, c)}
        role="gridcell"
        aria-colindex={c + 1}
        data-active={isActive || undefined}
        style={style}
        onClick={() => setActive({ row: r, col: c })}
        onDoubleClick={() => onCellActivate?.({ row: r, col: c }, row, col)}
        className={cn(
          'flex items-center overflow-hidden border-b border-divider bg-surface px-[var(--k-cell-px)] text-base whitespace-nowrap',
          col.align === 'right' && 'justify-end tabular-nums',
          sticky && 'sticky left-0 z-sticky',
          col.divider && 'border-r border-r-transparent',
          col.divider && scrolled && 'border-r-ring-control',
          col.cellClassName,
          isActive && !col.hideActiveOutline && 'outline-2 -outline-offset-2 outline-focus',
          !isActive && 'hover:bg-surface-hover',
        )}
      >
        {col.cell({ row, rowIndex: r, column: col, isActive })}
      </div>
    );
  };

  return (
    <div
      ref={scrollRef}
      role="grid"
      tabIndex={0}
      aria-rowcount={rows.length + 1 + (showFooter ? 1 : 0)}
      aria-colcount={columns.length}
      aria-busy={loading || undefined}
      aria-activedescendant={active ? cellId(active.row, active.col) : undefined}
      onKeyDown={onKeyDown}
      onScroll={(e) => { const on = e.currentTarget.scrollLeft > 0; setScrolled((v) => (v === on ? v : on)); }}
      className={cn('k-scroll-thin relative overflow-auto bg-surface outline-none focus-visible:outline-1 focus-visible:-outline-offset-1', className)}
      {...aria}
    >
      <div style={{ width: totalWidth, minWidth: '100%' }}>
        <div role="row" style={{ height: headerHeight, width: totalWidth }} className="sticky top-0 z-sticky flex border-b border-ring bg-surface-sunken">
          {columns.map((c, i) => {
            const sticky = i < stickyCount;
            return (
              <div
                key={c.id}
                role="columnheader"
                aria-colindex={i + 1}
                style={{ width: widths[i], minWidth: widths[i] }}
                className={cn(
                  'k-type-th group/th relative flex shrink-0 items-center overflow-hidden px-[var(--k-cell-px)] text-slate',
                  c.align === 'right' && 'justify-end',
                  sticky && 'sticky left-0 z-sticky bg-surface-sunken',
                  c.divider && 'border-r border-r-transparent',
                  c.divider && scrolled && 'border-r-ring-control',
                  c.headerClassName,
                )}
              >
                <span className="min-w-0 flex-1 truncate">{c.header}</span>
                {c.resizable !== false && (
                  <div
                    role="separator"
                    aria-orientation="vertical"
                    aria-label={`Resize ${c.label ?? (typeof c.header === 'string' ? c.header : c.id)}`}
                    tabIndex={-1}
                    onPointerDown={startResize(c, i)}
                    onKeyDown={resizeByKey(c, i)}
                    className="absolute top-0 right-0 h-full w-1.5 cursor-col-resize hover:bg-jade"
                  />
                )}
              </div>
            );
          })}
        </div>
        {rows.length === 0 && !loading ? (
          <div className="sticky left-0" style={{ width: viewW ?? '100%' }}>{empty}</div>
        ) : (
          <div role="rowgroup" style={{ height: bodyHeight, width: totalWidth }} className="relative">
            {vRows.map((vr) => {
              const row = rows[vr.index]!;
              return (
                <div
                  key={getRowId(row)}
                  role="row"
                  aria-rowindex={vr.index + 2}
                  onClick={() => onRowClick?.(row)}
                  style={{ position: 'absolute', top: 0, left: 0, width: totalWidth, height: rowHeight, transform: `translateY(${vr.start}px)` }}
                  className={cn('flex group hover:[&>div]:bg-surface-hover', rowClassName?.(row, vr.index))}
                >
                  {stickyCount > 0 && renderCell(row, vr.index, 0, { width: widths[0], height: rowHeight }, true)}
                  {colV.getVirtualItems().map((vc) => {
                    const c = vc.index + stickyCount;
                    return renderCell(row, vr.index, c, { position: 'absolute', left: offsets[c], width: widths[c], height: rowHeight }, false);
                  })}
                </div>
              );
            })}
          </div>
        )}
        {showFooter && (
          <div role="row" data-slot="footer" aria-rowindex={rows.length + 2} style={{ height: footerHeight, width: totalWidth }} className="sticky bottom-0 z-sticky flex border-t border-divider bg-surface-sunken">
            {columns.map((c, i) => (
              <div
                key={c.id}
                role="gridcell"
                aria-colindex={i + 1}
                data-footer-for={c.id}
                style={{ width: widths[i], minWidth: widths[i] }}
                className={cn(
                  'flex shrink-0 items-center overflow-hidden px-[var(--k-cell-px)] text-sm whitespace-nowrap',
                  c.align === 'right' && 'justify-end tabular-nums',
                  i < stickyCount && 'sticky left-0 z-sticky bg-surface-sunken',
                )}
              >
                {c.footer}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
