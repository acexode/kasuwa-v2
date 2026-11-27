import { z } from 'zod';
import { numericValue } from '../dashboards/aggregate';

export const METRICS = ['won_amount', 'won_count', 'pipeline_created', 'deals_created', 'tasks_completed'] as const;
export type Metric = (typeof METRICS)[number];
export const METRIC_LABELS: Record<Metric, string> = {
  won_amount: 'Revenue won', won_count: 'Deals won', pipeline_created: 'Pipeline created', deals_created: 'Deals created', tasks_completed: 'Tasks completed',
};

export const BadgeRuleSchema = z.object({
  metric: z.enum(METRICS),
  threshold: z.number().positive(),
  /** `allTime` or a calendar window ending now. */
  window: z.enum(['allTime', 'week', 'month', 'quarter', 'year']).default('month'),
});
export type BadgeRule = z.infer<typeof BadgeRuleSchema>;

export const PERIODS = ['today', 'week', 'month', 'quarter', 'year'] as const;
export type Period = (typeof PERIODS)[number];

const dayStart = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));

/** [from, to) of a calendar window containing `now` (UTC, weeks start Monday). */
export function windowRange(w: Period | BadgeRule['window'], now = new Date()): { from: Date; to: Date } {
  const t = dayStart(now);
  const add = (d: Date, days: number) => new Date(d.getTime() + days * 86_400_000);
  switch (w) {
    case 'today': return { from: t, to: add(t, 1) };
    case 'week': { const from = add(t, -((t.getUTCDay() + 6) % 7)); return { from, to: add(from, 7) }; }
    case 'month': return { from: new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), 1)), to: new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 1)) };
    case 'quarter': { const q = Math.floor(t.getUTCMonth() / 3) * 3; return { from: new Date(Date.UTC(t.getUTCFullYear(), q, 1)), to: new Date(Date.UTC(t.getUTCFullYear(), q + 3, 1)) }; }
    case 'year': return { from: new Date(Date.UTC(t.getUTCFullYear(), 0, 1)), to: new Date(Date.UTC(t.getUTCFullYear() + 1, 0, 1)) };
    case 'allTime': return { from: new Date(0), to: add(t, 3650) };
  }
}

export type Ranked = { memberId: string; value: number; rank: number };

/** Dense-free competition ranking (1, 2, 2, 4): ties share a rank. Zero scores are not ranked. */
export function rankMembers(values: Map<string, number>): Ranked[] {
  const list = [...values.entries()].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  let rank = 0;
  let prev: number | null = null;
  return list.map(([memberId, value], i) => {
    if (value !== prev) rank = i + 1;
    prev = value;
    return { memberId, value, rank };
  });
}

type Rec = Record<string, unknown>;
const inRange = (v: unknown, from: Date, to: Date) => {
  const t = typeof v === 'string' || v instanceof Date ? new Date(v).getTime() : NaN;
  return t >= from.getTime() && t < to.getTime();
};

/** Per-member metric value from opportunity or task rows already limited to the window. Pure, for tests. */
export function metricFromRows(metric: Metric, rows: Rec[], from: Date, to: Date): Map<string, number> {
  const out = new Map<string, number>();
  const add = (k: unknown, n: number) => { if (typeof k === 'string') out.set(k, (out.get(k) ?? 0) + n); };
  for (const r of rows) {
    switch (metric) {
      case 'won_amount': if (r.stage === 'WON' && inRange(r.closeDate, from, to)) add(r.ownerId, numericValue(r.amount) ?? 0); break;
      case 'won_count': if (r.stage === 'WON' && inRange(r.closeDate, from, to)) add(r.ownerId, 1); break;
      case 'pipeline_created': if (inRange(r.createdAt, from, to)) add(r.ownerId, numericValue(r.amount) ?? 0); break;
      case 'deals_created': if (inRange(r.createdAt, from, to)) add(r.ownerId, 1); break;
      case 'tasks_completed': if (r.status === 'DONE' && inRange(r.updatedAt, from, to)) add(r.assigneeId, 1); break;
    }
  }
  return out;
}

export const metricObject = (m: Metric): 'opportunity' | 'task' => (m === 'tasks_completed' ? 'task' : 'opportunity');
