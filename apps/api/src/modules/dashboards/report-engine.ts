import { getPath } from '@kasuwa/shared';
import { groupBucket, reduceValues, type AggregateOp, type GroupSpec } from './aggregate';

export type ReportAggregate = { op: AggregateOp; field?: string; label?: string };
export type ReportDef = {
  type: 'TABULAR' | 'SUMMARY' | 'MATRIX';
  columns: string[];
  groupings: { rows: GroupSpec[]; columns: GroupSpec[] };
  aggregates: ReportAggregate[];
  tz?: string;
};

export const MAX_ROW_GROUPINGS = 2;
export const MAX_COLUMN_GROUPINGS = 1;

export type TabularResult = { type: 'TABULAR'; columns: string[]; rows: unknown[][] };
export type SummaryGroup = {
  keys: string[];
  labels: string[];
  level: number;
  values: (number | null)[];
  count: number;
  children?: SummaryGroup[];
};
export type SummaryResult = { type: 'SUMMARY'; aggregateLabels: string[]; groups: SummaryGroup[]; totals: (number | null)[]; totalCount: number };
export type MatrixResult = {
  type: 'MATRIX';
  aggregateLabels: string[];
  rowHeaders: { key: string; label: string }[];
  columnHeaders: { key: string; label: string }[];
  /** cells[row][col] holds one value per aggregate. */
  cells: (number | null)[][][];
  rowTotals: (number | null)[][];
  columnTotals: (number | null)[][];
  grandTotals: (number | null)[];
};
export type ReportResult = TabularResult | SummaryResult | MatrixResult;

export function validateReportDef(def: ReportDef): string[] {
  const errs: string[] = [];
  if (def.groupings.rows.length > MAX_ROW_GROUPINGS) errs.push(`At most ${MAX_ROW_GROUPINGS} row groupings are allowed`);
  if (def.groupings.columns.length > MAX_COLUMN_GROUPINGS) errs.push(`At most ${MAX_COLUMN_GROUPINGS} column grouping is allowed`);
  if (def.type === 'TABULAR' && def.columns.length === 0) errs.push('A tabular report needs at least one column');
  if (def.type === 'SUMMARY' && (def.groupings.rows.length === 0 || def.groupings.columns.length > 0)) errs.push('A summary report needs 1-2 row groupings and no column grouping');
  if (def.type === 'MATRIX' && (def.groupings.rows.length === 0 || def.groupings.columns.length !== 1)) errs.push('A matrix report needs a row grouping and exactly one column grouping');
  if (def.type !== 'TABULAR' && def.aggregates.length === 0) errs.push('At least one aggregate is required');
  return errs;
}

const aggLabel = (a: ReportAggregate) => a.label ?? (a.field ? `${a.op}(${a.field})` : a.op);
const aggValues = (rows: unknown[], aggs: ReportAggregate[]) =>
  aggs.map((a) => {
    const v = reduceValues(a.op, rows.map((r) => (a.field ? getPath(r, a.field) : 1)));
    return typeof v === 'string' ? Number(v) : v;
  });

function cellText(v: unknown): unknown {
  if (v !== null && typeof v === 'object') return JSON.stringify(v);
  return v ?? null;
}

export function runReport(rows: unknown[], def: ReportDef): ReportResult {
  const errs = validateReportDef(def);
  if (errs.length) throw new Error(errs.join('; '));
  const tz = def.tz ?? 'UTC';

  if (def.type === 'TABULAR') {
    return { type: 'TABULAR', columns: def.columns, rows: rows.map((r) => def.columns.map((c) => cellText(getPath(r, c)))) };
  }

  const labels = def.aggregates.map(aggLabel);
  if (def.type === 'SUMMARY') {
    const build = (subset: unknown[], level: number, parentKeys: string[], parentLabels: string[]): SummaryGroup[] => {
      const spec = def.groupings.rows[level]!;
      const buckets = new Map<string, { label: string; sortKey: string; rows: unknown[] }>();
      for (const r of subset) {
        const b = groupBucket(r, spec, tz);
        const e = buckets.get(b.key) ?? { label: b.label, sortKey: b.sortKey, rows: [] };
        e.rows.push(r);
        buckets.set(b.key, e);
      }
      return [...buckets.entries()]
        .sort((a, b) => (a[1].sortKey < b[1].sortKey ? -1 : a[1].sortKey > b[1].sortKey ? 1 : 0))
        .map(([key, e]): SummaryGroup => ({
          keys: [...parentKeys, key],
          labels: [...parentLabels, e.label],
          level,
          values: aggValues(e.rows, def.aggregates),
          count: e.rows.length,
          children: level + 1 < def.groupings.rows.length ? build(e.rows, level + 1, [...parentKeys, key], [...parentLabels, e.label]) : undefined,
        }));
    };
    return { type: 'SUMMARY', aggregateLabels: labels, groups: build(rows, 0, [], []), totals: aggValues(rows, def.aggregates), totalCount: rows.length };
  }

  // MATRIX: rows (up to 2 levels, joined into a composite header) x 1 column grouping
  const rowSpecs = def.groupings.rows;
  const colSpec = def.groupings.columns[0]!;
  const rowMap = new Map<string, { label: string; sortKey: string }>();
  const colMap = new Map<string, { label: string; sortKey: string }>();
  const cellRows = new Map<string, unknown[]>();
  for (const r of rows) {
    const rb = rowSpecs.map((s) => groupBucket(r, s, tz));
    const rk = rb.map((b) => b.key).join(' / ');
    rowMap.set(rk, { label: rb.map((b) => b.label).join(' / '), sortKey: rb.map((b) => b.sortKey).join('\u0000') });
    const cb = groupBucket(r, colSpec, tz);
    colMap.set(cb.key, { label: cb.label, sortKey: cb.sortKey });
    const ck = `${rk}\u0001${cb.key}`;
    const arr = cellRows.get(ck) ?? [];
    arr.push(r);
    cellRows.set(ck, arr);
  }
  const sorted = (m: Map<string, { label: string; sortKey: string }>) =>
    [...m.entries()].sort((a, b) => (a[1].sortKey < b[1].sortKey ? -1 : a[1].sortKey > b[1].sortKey ? 1 : 0)).map(([key, v]) => ({ key, label: v.label }));
  const rowHeaders = sorted(rowMap);
  const columnHeaders = sorted(colMap);
  const empty = def.aggregates.map(() => null as number | null);
  const cells = rowHeaders.map((rh) =>
    columnHeaders.map((ch) => {
      const rs = cellRows.get(`${rh.key}\u0001${ch.key}`);
      return rs ? aggValues(rs, def.aggregates) : empty;
    }),
  );
  const rowTotals = rowHeaders.map((rh) =>
    aggValues(columnHeaders.flatMap((ch) => cellRows.get(`${rh.key}\u0001${ch.key}`) ?? []), def.aggregates),
  );
  const columnTotals = columnHeaders.map((ch) =>
    aggValues(rowHeaders.flatMap((rh) => cellRows.get(`${rh.key}\u0001${ch.key}`) ?? []), def.aggregates),
  );
  return { type: 'MATRIX', aggregateLabels: labels, rowHeaders, columnHeaders, cells, rowTotals, columnTotals, grandTotals: aggValues(rows, def.aggregates) };
}

/** Flattens any report result into a header + rows grid (for CSV/XLSX export and email delivery). */
export function reportToGrid(res: ReportResult, groupLabels: string[] = []): { header: string[]; rows: unknown[][] } {
  if (res.type === 'TABULAR') return { header: res.columns, rows: res.rows };
  if (res.type === 'SUMMARY') {
    const depth = Math.max(1, groupLabels.length || 1);
    const out: unknown[][] = [];
    const walk = (gs: SummaryGroup[]) => {
      for (const g of gs) {
        if (!g.children) out.push([...g.labels, ...Array(depth - g.labels.length).fill(''), g.count, ...g.values]);
        else walk(g.children);
      }
    };
    walk(res.groups);
    out.push([...Array(depth).fill('').map((_, i) => (i === 0 ? 'Total' : '')), res.totalCount, ...res.totals]);
    const header = [...Array.from({ length: depth }, (_, i) => groupLabels[i] ?? `Group ${i + 1}`), 'Count', ...res.aggregateLabels];
    return { header, rows: out };
  }
  const single = res.aggregateLabels.length === 1;
  const header = [groupLabels[0] ?? 'Row', ...res.columnHeaders.flatMap((c) => res.aggregateLabels.map((a) => (single ? c.label : `${c.label} / ${a}`))), ...res.aggregateLabels.map((a) => `Total ${a}`)];
  const rows = res.rowHeaders.map((rh, i) => [rh.label, ...res.cells[i]!.flat(), ...res.rowTotals[i]!]);
  rows.push(['Total', ...res.columnTotals.flat(), ...res.grandTotals]);
  return { header, rows };
}
