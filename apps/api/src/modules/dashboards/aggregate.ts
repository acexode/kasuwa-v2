import { getPath } from '@kasuwa/shared';

export const AGGREGATE_OPS = [
  'count', 'countUnique', 'countEmpty', 'countNotEmpty', 'percentEmpty', 'percentNotEmpty',
  'countTrue', 'countFalse', 'sum', 'avg', 'min', 'max',
] as const;
export type AggregateOp = (typeof AGGREGATE_OPS)[number];

export const DATE_GRANULARITIES = ['day', 'week', 'month', 'quarter', 'year', 'dayOfWeek', 'monthOfYear'] as const;
export type DateGranularity = (typeof DATE_GRANULARITIES)[number];

export function isEmptyValue(v: unknown): boolean {
  return v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0);
}

/** Money is `{amountMinor, currencyCode}`; aggregate over the numeric amount. */
export function numericValue(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'object' && v !== null && 'amountMinor' in v) return numericValue((v as { amountMinor: unknown }).amountMinor);
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

/** Reduces the values of one field (already extracted per row) with an operation. Null when undefined (avg of nothing). */
export function reduceValues(op: AggregateOp, values: unknown[]): number | string | null {
  const total = values.length;
  switch (op) {
    case 'count': return total;
    case 'countUnique': return new Set(values.filter((v) => !isEmptyValue(v)).map((v) => JSON.stringify(v))).size;
    case 'countEmpty': return values.filter(isEmptyValue).length;
    case 'countNotEmpty': return values.filter((v) => !isEmptyValue(v)).length;
    case 'percentEmpty': return total ? (values.filter(isEmptyValue).length / total) * 100 : null;
    case 'percentNotEmpty': return total ? (values.filter((v) => !isEmptyValue(v)).length / total) * 100 : null;
    case 'countTrue': return values.filter((v) => v === true).length;
    case 'countFalse': return values.filter((v) => v === false).length;
    default: {
      const nums = values.map(numericValue).filter((n): n is number => n !== null);
      if (op === 'sum') return nums.reduce((a, b) => a + b, 0);
      if (!nums.length) {
        if (op === 'min' || op === 'max') {
          const strs = values.filter((v): v is string => typeof v === 'string' && v !== '').sort();
          return strs.length ? (op === 'min' ? strs[0]! : strs[strs.length - 1]!) : null;
        }
        return null;
      }
      if (op === 'avg') return nums.reduce((a, b) => a + b, 0) / nums.length;
      if (op === 'min') return Math.min(...nums);
      return Math.max(...nums);
    }
  }
}

const DOW = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function zonedParts(d: Date, tz: string): { y: number; m: number; d: number; dow: number } {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short' });
  const p = Object.fromEntries(f.formatToParts(d).map((x) => [x.type, x.value]));
  const dow = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday as string);
  return { y: Number(p.year), m: Number(p.month), d: Number(p.day), dow };
}

const pad = (n: number) => String(n).padStart(2, '0');

export type Bucket = { key: string; label: string; sortKey: string };

/** Buckets a date/ISO string into a granularity. Weeks start on Monday. Null for empty/invalid input. */
export function dateBucket(value: unknown, g: DateGranularity, tz = 'UTC'): Bucket | null {
  if (isEmptyValue(value)) return null;
  const dt = value instanceof Date ? value : new Date(String(value));
  if (Number.isNaN(dt.getTime())) return null;
  // Plain dates (no time) must not shift with the time zone.
  const plain = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
  const p = plain ? { y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate(), dow: dt.getUTCDay() } : zonedParts(dt, tz);
  switch (g) {
    case 'day': {
      const k = `${p.y}-${pad(p.m)}-${pad(p.d)}`;
      return { key: k, label: k, sortKey: k };
    }
    case 'week': {
      const monday = new Date(Date.UTC(p.y, p.m - 1, p.d - ((p.dow + 6) % 7)));
      const k = `${monday.getUTCFullYear()}-${pad(monday.getUTCMonth() + 1)}-${pad(monday.getUTCDate())}`;
      return { key: k, label: `Week of ${k}`, sortKey: k };
    }
    case 'month': {
      const k = `${p.y}-${pad(p.m)}`;
      return { key: k, label: k, sortKey: k };
    }
    case 'quarter': {
      const q = Math.floor((p.m - 1) / 3) + 1;
      return { key: `${p.y}-Q${q}`, label: `${p.y} Q${q}`, sortKey: `${p.y}-${q}` };
    }
    case 'year':
      return { key: String(p.y), label: String(p.y), sortKey: String(p.y) };
    case 'dayOfWeek':
      return { key: DOW[p.dow]!, label: DOW[p.dow]!, sortKey: String((p.dow + 6) % 7) };
    case 'monthOfYear':
      return { key: MONTHS[p.m - 1]!, label: MONTHS[p.m - 1]!, sortKey: pad(p.m) };
  }
}

export type GroupSpec = { field: string; granularity?: DateGranularity };

export type ChartSpec = {
  aggregate: { op: AggregateOp; field?: string };
  groupBy?: GroupSpec;
  secondaryGroupBy?: GroupSpec;
  cumulative?: boolean;
  omitNull?: boolean;
  sort?: 'keyAsc' | 'keyDesc' | 'valueAsc' | 'valueDesc' | 'position';
  /** Display order of select-option groups (option values). Used by `sort: 'position'`. */
  optionOrder?: string[];
  tz?: string;
  limit?: number;
};

export type ChartPoint = { key: string; label: string; value: number | null; series?: Record<string, number | null> };
export type ChartResult = { points: ChartPoint[]; seriesKeys: string[] };

export const NULL_KEY = '(none)';
const NULL_BUCKET: Bucket = { key: NULL_KEY, label: 'No value', sortKey: '￿' };

export function groupBucket(rec: unknown, g: GroupSpec, tz: string): Bucket {
  const raw = getPath(rec, g.field);
  if (g.granularity) return dateBucket(raw, g.granularity, tz) ?? NULL_BUCKET;
  if (isEmptyValue(raw)) return NULL_BUCKET;
  const s = Array.isArray(raw) ? raw.map(String).join(', ') : typeof raw === 'object' ? JSON.stringify(raw) : String(raw);
  return { key: s, label: s, sortKey: s };
}

/** Computes chart data over rows: group, aggregate, optional second grouping, cumulative, sort, omit nulls. */
export function computeChart(rows: unknown[], spec: ChartSpec): ChartResult {
  const tz = spec.tz ?? 'UTC';
  const valueOf = (r: unknown) => (spec.aggregate.field ? getPath(r, spec.aggregate.field) : 1);
  type Acc = { bucket: Bucket; values: unknown[]; series: Map<string, unknown[]> };
  const groups = new Map<string, Acc>();
  const seriesKeys = new Set<string>();

  for (const r of rows) {
    const b = spec.groupBy ? groupBucket(r, spec.groupBy, tz) : { key: 'all', label: 'All', sortKey: '' };
    let acc = groups.get(b.key);
    if (!acc) groups.set(b.key, (acc = { bucket: b, values: [], series: new Map() }));
    acc.values.push(valueOf(r));
    if (spec.secondaryGroupBy) {
      const sk = groupBucket(r, spec.secondaryGroupBy, tz).key;
      seriesKeys.add(sk);
      const arr = acc.series.get(sk) ?? [];
      arr.push(valueOf(r));
      acc.series.set(sk, arr);
    }
  }

  const reduce = (vals: unknown[]): number | null => {
    const v = reduceValues(spec.aggregate.op, vals);
    return typeof v === 'string' ? Number(v) : v;
  };

  let list = [...groups.values()].filter((g) => !(spec.omitNull && g.bucket.key === NULL_KEY));
  const sortMode = spec.sort ?? (spec.groupBy?.granularity ? 'keyAsc' : 'valueDesc');
  const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  const order = spec.optionOrder;
  list.sort((a, b) => {
    if (order && sortMode === 'position') {
      const ia = order.indexOf(a.bucket.key);
      const ib = order.indexOf(b.bucket.key);
      return (ia < 0 ? 1e9 : ia) - (ib < 0 ? 1e9 : ib);
    }
    if (sortMode === 'keyAsc') return cmp(a.bucket.sortKey, b.bucket.sortKey);
    if (sortMode === 'keyDesc') return cmp(b.bucket.sortKey, a.bucket.sortKey);
    const va = reduce(a.values) ?? -Infinity;
    const vb = reduce(b.values) ?? -Infinity;
    return sortMode === 'valueAsc' ? va - vb : vb - va;
  });
  if (spec.limit) list = list.slice(0, spec.limit);

  const sKeys = [...seriesKeys].filter((k) => !(spec.omitNull && k === NULL_KEY)).sort();
  const running: Record<string, number> = {};
  let runTotal = 0;
  const points = list.map((g): ChartPoint => {
    let value = reduce(g.values);
    if (spec.cumulative && value !== null) value = runTotal += value;
    const pt: ChartPoint = { key: g.bucket.key, label: g.bucket.label, value };
    if (spec.secondaryGroupBy) {
      pt.series = {};
      for (const k of sKeys) {
        let sv = g.series.has(k) ? reduce(g.series.get(k)!) : null;
        if (spec.cumulative && sv !== null) sv = running[k] = (running[k] ?? 0) + sv;
        pt.series[k] = sv;
      }
    }
    return pt;
  });
  return { points, seriesKeys: sKeys };
}
