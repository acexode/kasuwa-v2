import { getPath } from '@kasuwa/shared';
import { z } from 'zod';
import { FilterSchema } from '@kasuwa/shared';
import { AGGREGATE_OPS, dateBucket, groupBucket, isEmptyValue, reduceValues, type AggregateOp, type DateGranularity, type GroupSpec } from './aggregate';

const num = (v: number | string | null): number | null => (typeof v === 'string' ? Number(v) : v);
const Agg = z.object({ op: z.enum(AGGREGATE_OPS), field: z.string().optional() }).default({ op: 'count' });

/** Gauge: one aggregate against a target, with colour bands (percentages of target). */
export const GaugeSpec = z.object({
  kind: z.literal('GAUGE'), object: z.string().min(1), filter: FilterSchema.optional(), aggregate: Agg,
  target: z.number().positive(), warnBelowPct: z.number().min(0).max(200).default(50), goodAtPct: z.number().min(0).max(200).default(90),
});
export const HeatmapSpec = z.object({
  kind: z.literal('HEATMAP'), object: z.string().min(1), filter: FilterSchema.optional(), aggregate: Agg,
  x: z.object({ field: z.string().min(1), granularity: z.enum(['day', 'week', 'month', 'quarter', 'year', 'dayOfWeek', 'monthOfYear']).optional() }),
  y: z.object({ field: z.string().min(1), granularity: z.enum(['day', 'week', 'month', 'quarter', 'year', 'dayOfWeek', 'monthOfYear']).optional() }),
});
export const CohortSpec = z.object({
  kind: z.literal('COHORT'), object: z.string().min(1), filter: FilterSchema.optional(),
  cohortField: z.string().default('createdAt'), eventField: z.string().min(1),
  granularity: z.enum(['week', 'month']).default('month'), maxOffsets: z.number().int().min(1).max(24).default(6),
});
export const FunnelSpec = z.object({
  kind: z.literal('FUNNEL'), object: z.string().min(1), filter: FilterSchema.optional(), stageField: z.string().default('stage'),
  /** Ordered stage values, first = top of the funnel. Defaults to the select options order. */
  stages: z.array(z.string()).min(2).max(20).optional(), aggregate: Agg,
});
export const AdvancedChartSchema = z.discriminatedUnion('kind', [GaugeSpec, HeatmapSpec, CohortSpec, FunnelSpec]);
export type AdvancedChartSpec = z.infer<typeof AdvancedChartSchema>;

const reduce = (op: AggregateOp, vals: unknown[]) => num(reduceValues(op, vals));

export type GaugeResult = { kind: 'GAUGE'; value: number; target: number; pct: number; band: 'bad' | 'warn' | 'good' };
export function computeGauge(rows: unknown[], spec: z.infer<typeof GaugeSpec>): GaugeResult {
  const value = reduce(spec.aggregate.op, rows.map((r) => (spec.aggregate.field ? getPath(r, spec.aggregate.field) : 1))) ?? 0;
  const pct = Math.round((value / spec.target) * 1000) / 10;
  return { kind: 'GAUGE', value, target: spec.target, pct, band: pct >= spec.goodAtPct ? 'good' : pct < spec.warnBelowPct ? 'bad' : 'warn' };
}

export type HeatmapResult = {
  kind: 'HEATMAP'; xLabels: string[]; yLabels: string[]; cells: (number | null)[][]; min: number | null; max: number | null;
};
export function computeHeatmap(rows: unknown[], spec: z.infer<typeof HeatmapSpec>, tz = 'UTC'): HeatmapResult {
  const xs = new Map<string, { label: string; sortKey: string }>();
  const ys = new Map<string, { label: string; sortKey: string }>();
  const cellVals = new Map<string, unknown[]>();
  const xSpec: GroupSpec = { field: spec.x.field, granularity: spec.x.granularity as DateGranularity | undefined };
  const ySpec: GroupSpec = { field: spec.y.field, granularity: spec.y.granularity as DateGranularity | undefined };
  for (const r of rows) {
    const xb = groupBucket(r, xSpec, tz);
    const yb = groupBucket(r, ySpec, tz);
    xs.set(xb.key, xb);
    ys.set(yb.key, yb);
    const k = `${yb.key}\u0001${xb.key}`;
    const list = cellVals.get(k) ?? [];
    list.push(spec.aggregate.field ? getPath(r, spec.aggregate.field) : 1);
    cellVals.set(k, list);
  }
  const sorted = (m: Map<string, { label: string; sortKey: string }>) => [...m.entries()].sort((a, b) => (a[1].sortKey < b[1].sortKey ? -1 : a[1].sortKey > b[1].sortKey ? 1 : 0));
  const xKeys = sorted(xs);
  const yKeys = sorted(ys);
  const cells = yKeys.map(([yk]) => xKeys.map(([xk]) => {
    const v = cellVals.get(`${yk}\u0001${xk}`);
    return v ? reduce(spec.aggregate.op, v) : null;
  }));
  const flat = cells.flat().filter((v): v is number => v !== null);
  return {
    kind: 'HEATMAP', xLabels: xKeys.map(([, v]) => v.label), yLabels: yKeys.map(([, v]) => v.label), cells,
    min: flat.length ? Math.min(...flat) : null, max: flat.length ? Math.max(...flat) : null,
  };
}

export type CohortResult = {
  kind: 'COHORT'; offsets: number[];
  cohorts: { key: string; label: string; size: number; /** Cumulative share (0-100) of the cohort whose event happened within k periods; null beyond the data. */ retention: (number | null)[] }[];
};
const monthIndex = (key: string): number => { const [y, m] = key.split('-').map(Number); return y! * 12 + (m! - 1); };
const weekIndex = (key: string): number => Math.floor(new Date(`${key}T00:00:00Z`).getTime() / (7 * 86_400_000));

/**
 * Cohort analysis: records are grouped by the period of `cohortField`; for each cohort, the cumulative percentage of records
 * whose `eventField` date falls within k periods of the cohort period. Records with no event count in the cohort size only.
 */
export function computeCohort(rows: unknown[], spec: z.infer<typeof CohortSpec>, now = new Date(), tz = 'UTC'): CohortResult {
  const g: DateGranularity = spec.granularity;
  const idx = g === 'month' ? monthIndex : weekIndex;
  const nowKey = dateBucket(now, g, tz)!.key;
  const byCohort = new Map<string, { label: string; offsets: (number | null)[] }>();
  for (const r of rows) {
    const cb = dateBucket(getPath(r, spec.cohortField), g, tz);
    if (!cb) continue;
    const e = byCohort.get(cb.key) ?? { label: cb.label, offsets: [] };
    const eventRaw = getPath(r, spec.eventField);
    const eb = isEmptyValue(eventRaw) ? null : dateBucket(eventRaw, g, tz);
    e.offsets.push(eb ? Math.max(0, idx(eb.key) - idx(cb.key)) : null);
    byCohort.set(cb.key, e);
  }
  const offsets = Array.from({ length: spec.maxOffsets + 1 }, (_, i) => i);
  const cohorts = [...byCohort.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([key, c]) => {
    const age = idx(nowKey) - idx(key);
    return {
      key, label: c.label, size: c.offsets.length,
      retention: offsets.map((k) => (k > age ? null : Math.round((c.offsets.filter((o) => o !== null && o <= k).length / c.offsets.length) * 1000) / 10)),
    };
  });
  return { kind: 'COHORT', offsets, cohorts };
}

export type FunnelResult = { kind: 'FUNNEL'; steps: { key: string; label: string; value: number; /** Share of the first step. */ pctOfTop: number; /** Share of the previous step. */ pctOfPrevious: number | null }[] };
/**
 * Funnel semantics: a record that reached a stage also passed all earlier ones, so each step counts records at that
 * stage or any later one (cumulative from the bottom).
 */
export function computeFunnel(rows: unknown[], spec: z.infer<typeof FunnelSpec>, stages: string[], labels: Map<string, string> = new Map()): FunnelResult {
  const rank = new Map(stages.map((s, i) => [s, i]));
  const perStage = stages.map(() => [] as unknown[]);
  for (const r of rows) {
    const i = rank.get(String(getPath(r, spec.stageField)));
    if (i === undefined) continue;
    perStage[i]!.push(spec.aggregate.field ? getPath(r, spec.aggregate.field) : 1);
  }
  const values: number[] = new Array(stages.length).fill(0);
  let tail: unknown[] = [];
  for (let i = stages.length - 1; i >= 0; i--) {
    tail = [...tail, ...perStage[i]!];
    values[i] = spec.aggregate.op === 'count' ? tail.length : (reduce(spec.aggregate.op, tail) ?? 0);
  }
  const top = values[0] || 0;
  return {
    kind: 'FUNNEL',
    steps: stages.map((s, i) => ({
      key: s, label: labels.get(s) ?? s, value: values[i]!, pctOfTop: top ? Math.round((values[i]! / top) * 1000) / 10 : 0,
      pctOfPrevious: i === 0 ? null : values[i - 1] ? Math.round((values[i]! / values[i - 1]!) * 1000) / 10 : null,
    })),
  };
}
