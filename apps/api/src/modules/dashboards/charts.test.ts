import { describe, expect, it } from 'vitest';
import { computeChart, dateBucket, reduceValues } from './aggregate';
import { reportToGrid, runReport, validateReportDef, type ReportDef } from './report-engine';

const rows = [
  { stage: 'NEW', owner: 'a', amount: { amountMinor: '1000', currencyCode: 'NGN' }, closed: '2026-01-05', won: true, name: 'x' },
  { stage: 'NEW', owner: 'b', amount: { amountMinor: '500', currencyCode: 'NGN' }, closed: '2026-01-20', won: false, name: '' },
  { stage: 'WON', owner: 'a', amount: { amountMinor: '2500', currencyCode: 'NGN' }, closed: '2026-02-03', won: true, name: 'y' },
  { stage: null, owner: 'a', amount: null, closed: null, won: null, name: null },
];

describe('reduceValues', () => {
  it('covers the extended operations', () => {
    const v = ['a', 'a', '', null];
    expect(reduceValues('count', v)).toBe(4);
    expect(reduceValues('countUnique', v)).toBe(1);
    expect(reduceValues('countEmpty', v)).toBe(2);
    expect(reduceValues('countNotEmpty', v)).toBe(2);
    expect(reduceValues('percentEmpty', v)).toBe(50);
    expect(reduceValues('percentNotEmpty', v)).toBe(50);
    expect(reduceValues('countTrue', [true, false, true, null])).toBe(2);
    expect(reduceValues('countFalse', [true, false, true, null])).toBe(1);
  });
  it('sums money and ignores nulls', () => {
    expect(reduceValues('sum', rows.map((r) => r.amount))).toBe(4000);
    expect(reduceValues('avg', [2, 4, null])).toBe(3);
    expect(reduceValues('avg', [null])).toBeNull();
    expect(reduceValues('max', [3, 9, 1])).toBe(9);
  });
});

describe('dateBucket', () => {
  it('buckets by granularity', () => {
    expect(dateBucket('2026-02-11', 'month')?.key).toBe('2026-02');
    expect(dateBucket('2026-02-11', 'quarter')?.key).toBe('2026-Q1');
    expect(dateBucket('2026-02-11', 'week')?.key).toBe('2026-02-09'); // Monday
    expect(dateBucket('2026-02-11', 'dayOfWeek')?.label).toBe('Wednesday');
    expect(dateBucket('2026-02-11', 'monthOfYear')?.label).toBe('February');
    expect(dateBucket('2026-02-11', 'year')?.key).toBe('2026');
    expect(dateBucket(null, 'day')).toBeNull();
  });
  it('respects the time zone for timestamps', () => {
    // 23:30 UTC is already the next day in Lagos (UTC+1)
    expect(dateBucket('2026-03-01T23:30:00Z', 'day', 'Africa/Lagos')?.key).toBe('2026-03-02');
    expect(dateBucket('2026-03-01T23:30:00Z', 'day', 'UTC')?.key).toBe('2026-03-01');
  });
});

describe('computeChart', () => {
  it('groups and sorts by value desc by default', () => {
    const r = computeChart(rows, { aggregate: { op: 'count' }, groupBy: { field: 'stage' } });
    expect(r.points.map((p) => [p.key, p.value])).toEqual([['NEW', 2], ['WON', 1], ['(none)', 1]]);
  });
  it('omits nulls', () => {
    const r = computeChart(rows, { aggregate: { op: 'count' }, groupBy: { field: 'stage' }, omitNull: true });
    expect(r.points).toHaveLength(2);
  });
  it('sums a currency field by month with cumulative mode', () => {
    const r = computeChart(rows, {
      aggregate: { op: 'sum', field: 'amount' }, groupBy: { field: 'closed', granularity: 'month' }, cumulative: true, omitNull: true,
    });
    expect(r.points.map((p) => [p.key, p.value])).toEqual([['2026-01', 1500], ['2026-02', 4000]]);
  });
  it('supports a secondary group-by', () => {
    const r = computeChart(rows, { aggregate: { op: 'count' }, groupBy: { field: 'stage' }, secondaryGroupBy: { field: 'owner' }, omitNull: true, sort: 'keyAsc' });
    expect(r.seriesKeys).toEqual(['a', 'b']);
    expect(r.points[0]).toMatchObject({ key: 'NEW', series: { a: 1, b: 1 } });
    expect(r.points[1]!.series).toEqual({ a: 1, b: null });
  });
  it('orders by option position', () => {
    const r = computeChart(rows, { aggregate: { op: 'count' }, groupBy: { field: 'stage' }, sort: 'position', optionOrder: ['WON', 'NEW'], omitNull: true });
    expect(r.points.map((p) => p.key)).toEqual(['WON', 'NEW']);
  });
  it('computes a KPI without grouping', () => {
    const r = computeChart(rows, { aggregate: { op: 'countTrue', field: 'won' } });
    expect(r.points[0]!.value).toBe(2);
  });
});

describe('reports', () => {
  const base: ReportDef = { type: 'TABULAR', columns: ['stage', 'name'], groupings: { rows: [], columns: [] }, aggregates: [] };
  it('validates grouping limits', () => {
    expect(validateReportDef({ ...base, type: 'MATRIX', groupings: { rows: [{ field: 'a' }, { field: 'b' }, { field: 'c' }], columns: [{ field: 'd' }] }, aggregates: [{ op: 'count' }] }).length).toBeGreaterThan(0);
    expect(validateReportDef({ ...base, columns: [] }).length).toBe(1);
  });
  it('runs tabular', () => {
    const r = runReport(rows, base);
    expect(r.type === 'TABULAR' && r.rows[0]).toEqual(['NEW', 'x']);
  });
  it('runs summary with nested groups and totals', () => {
    const r = runReport(rows, { ...base, type: 'SUMMARY', groupings: { rows: [{ field: 'stage' }, { field: 'owner' }], columns: [] }, aggregates: [{ op: 'sum', field: 'amount' }] });
    if (r.type !== 'SUMMARY') throw new Error();
    expect(r.totals).toEqual([4000]);
    const neW = r.groups.find((g) => g.keys[0] === 'NEW')!;
    expect(neW.values).toEqual([1500]);
    expect(neW.children!.map((c) => c.values[0])).toEqual([1000, 500]);
  });
  it('runs a matrix pivot with totals and flattens to a grid', () => {
    const r = runReport(rows, { ...base, type: 'MATRIX', groupings: { rows: [{ field: 'stage' }], columns: [{ field: 'owner' }] }, aggregates: [{ op: 'count' }] });
    if (r.type !== 'MATRIX') throw new Error();
    expect(r.columnHeaders.map((c) => c.key)).toEqual(['a', 'b']);
    expect(r.grandTotals).toEqual([4]);
    const grid = reportToGrid(r, ['Stage']);
    expect(grid.header[0]).toBe('Stage');
    expect(grid.rows.at(-1)![0]).toBe('Total');
  });
});
