import { FilterSchema } from '@kasuwa/shared';
import { z } from 'zod';
import { AGGREGATE_OPS, DATE_GRANULARITIES } from './aggregate';

const uuid = z.string().uuid();
const GroupSpec = z.object({ field: z.string().min(1), granularity: z.enum(DATE_GRANULARITIES).optional() });

export const ChartSpecSchema = z.object({
  aggregate: z.object({ op: z.enum(AGGREGATE_OPS), field: z.string().optional() }).default({ op: 'count' }),
  groupBy: GroupSpec.optional(),
  secondaryGroupBy: GroupSpec.optional(),
  cumulative: z.boolean().optional(),
  omitNull: z.boolean().optional(),
  sort: z.enum(['keyAsc', 'keyDesc', 'valueAsc', 'valueDesc', 'position']).optional(),
  limit: z.number().int().min(1).max(500).optional(),
});

export const ChartRequestSchema = ChartSpecSchema.extend({
  object: z.string().min(1),
  filter: FilterSchema.optional(),
});
export type ChartRequest = z.infer<typeof ChartRequestSchema>;

export const WIDGET_TYPES = ['KPI', 'BAR', 'LINE', 'PIE', 'TABLE', 'RICH_TEXT', 'IFRAME', 'FUNNEL', 'GAUGE', 'HEATMAP', 'COHORT'] as const;

export const GridSchema = z.object({ x: z.number().int().min(0), y: z.number().int().min(0), w: z.number().int().min(1).max(24), h: z.number().int().min(1).max(40) });

/** Widget config is type-dependent; chart-like widgets carry `object` + a chart spec, TABLE carries columns. */
export const WidgetConfigSchema = z
  .object({
    object: z.string().optional(),
    filter: FilterSchema.optional(),
    columns: z.array(z.string()).max(20).optional(),
    sort: z.array(z.object({ field: z.string(), dir: z.enum(['asc', 'desc']) })).max(3).optional(),
    limit: z.number().int().min(1).max(100).optional(),
    text: z.string().max(20_000).optional(),
    url: z.string().url().max(2000).optional(),
    color: z.string().max(40).optional(),
  })
  .merge(ChartSpecSchema.partial())
  .passthrough();

export const CreateWidgetSchema = z.object({
  type: z.enum(WIDGET_TYPES),
  title: z.string().max(200).nullish(),
  grid: GridSchema.default({ x: 0, y: 0, w: 4, h: 3 }),
  config: WidgetConfigSchema.default({}),
});
export const UpdateWidgetSchema = z.object({ type: z.enum(WIDGET_TYPES), title: z.string().max(200).nullish(), grid: GridSchema, config: WidgetConfigSchema }).partial();

/** A dashboard-wide filter applies to every widget on the same object, as a condition on `field`. */
export const DashboardFilterSchema = z.object({
  id: z.string().min(1).max(60),
  label: z.string().max(120).optional(),
  object: z.string().min(1),
  field: z.string().min(1),
  condition: z.record(z.string(), z.unknown()),
});
export type DashboardFilter = z.infer<typeof DashboardFilterSchema>;

export const CreateDashboardSchema = z.object({
  title: z.string().trim().min(1).max(200),
  layout: z.record(z.string(), z.unknown()).default({}),
  filters: z.array(DashboardFilterSchema).max(10).default([]),
  widgets: z.array(CreateWidgetSchema).max(50).optional(),
});
export const UpdateDashboardSchema = z.object({ title: z.string().trim().min(1).max(200), layout: z.record(z.string(), z.unknown()), filters: z.array(DashboardFilterSchema).max(10) }).partial();

export const LayoutSchema = z.object({ items: z.array(z.object({ id: uuid, grid: GridSchema })).min(1).max(100) });

export const WidgetDataQuerySchema = z.object({ filters: z.array(DashboardFilterSchema).max(10).optional() });

// ---- reports ----
const ReportGroup = z.object({ field: z.string(), granularity: z.enum(DATE_GRANULARITIES).optional() });
export const ReportBodySchema = z.object({
  name: z.string().trim().min(1).max(200),
  type: z.enum(['TABULAR', 'SUMMARY', 'MATRIX']),
  objectId: uuid,
  columns: z.array(z.string()).max(50).default([]),
  groupings: z.object({ rows: z.array(ReportGroup).max(2).default([]), columns: z.array(ReportGroup).max(1).default([]) }).default({ rows: [], columns: [] }),
  aggregates: z.array(z.object({ op: z.enum(AGGREGATE_OPS), field: z.string().optional(), label: z.string().optional() })).max(10).default([]),
  filter: FilterSchema.default({}),
});
export const UpdateReportSchema = z.object({
  name: z.string().trim().min(1).max(200), type: z.enum(['TABULAR', 'SUMMARY', 'MATRIX']), objectId: uuid, columns: z.array(z.string()).max(50),
  groupings: z.object({ rows: z.array(ReportGroup).max(2), columns: z.array(ReportGroup).max(1) }), aggregates: z.array(z.object({ op: z.enum(AGGREGATE_OPS), field: z.string().optional(), label: z.string().optional() })).max(10), filter: FilterSchema,
}).partial();

export const ScheduleSchema = z.object({
  targetType: z.enum(['REPORT', 'DASHBOARD', 'JOINED_REPORT']),
  targetId: uuid,
  cron: z.string().min(9).max(100),
  tz: z.string().default('UTC'),
  recipients: z.array(z.string().email()).min(1).max(50),
  format: z.enum(['CSV', 'XLSX', 'PDF']).default('CSV'),
  isActive: z.boolean().default(true),
});
