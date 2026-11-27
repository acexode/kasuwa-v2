import { z } from 'zod';

export const LAYOUT_TYPES = ['RECORD_PAGE', 'RECORD_INDEX', 'DASHBOARD', 'STANDALONE'] as const;
export const WIDGET_TYPES = [
  'FIELDS', 'FIELD', 'RICH_TEXT', 'TIMELINE', 'TASKS', 'NOTES', 'FILES', 'EMAILS', 'CALENDAR',
  'RELATED_TABLE', 'CHART', 'IFRAME', 'WORKFLOW_RUNS', 'CUSTOM',
] as const;
export type WidgetType = (typeof WIDGET_TYPES)[number];

export const GridSchema = z.object({
  x: z.number().int().min(0),
  y: z.number().int().min(0),
  w: z.number().int().min(1).max(12),
  h: z.number().int().min(1).max(60),
});
export type Grid = z.infer<typeof GridSchema>;

export const WidgetInputSchema = z.object({
  id: z.string().uuid().optional(),
  type: z.enum(WIDGET_TYPES),
  title: z.string().default(''),
  config: z.record(z.string(), z.unknown()).default({}),
  grid: GridSchema.default({ x: 0, y: 0, w: 12, h: 6 }),
  position: z.number().default(0),
  // Filter DSL evaluated against the record; null/absent = always shown.
  conditionalDisplay: z.record(z.string(), z.unknown()).nullable().optional(),
});
export type WidgetInput = z.infer<typeof WidgetInputSchema>;

export const TabInputSchema = z.object({
  id: z.string().uuid().optional(),
  title: z.string().min(1),
  icon: z.string().nullable().optional(),
  layoutMode: z.enum(['grid', 'vertical']).default('vertical'),
  position: z.number().default(0),
  widgets: z.array(WidgetInputSchema).default([]),
});
export type TabInput = z.infer<typeof TabInputSchema>;

export const LayoutInputSchema = z.object({
  name: z.string().min(1),
  type: z.enum(LAYOUT_TYPES),
  objectId: z.string().uuid().nullable().optional(),
  recordTypeId: z.string().nullable().optional(),
  roleIds: z.array(z.string().uuid()).default([]),
  programmeIds: z.array(z.string().uuid()).default([]),
  tabs: z.array(TabInputSchema).default([]),
});
export type LayoutInput = z.infer<typeof LayoutInputSchema>;

export type LayoutWidget = WidgetInput & { id: string };
export type LayoutTab = Omit<TabInput, 'widgets' | 'id'> & { id: string; widgets: LayoutWidget[] };
export type Layout = {
  id: string;
  name: string;
  type: (typeof LAYOUT_TYPES)[number];
  objectId: string | null;
  recordTypeId: string | null;
  roleIds: string[];
  programmeIds: string[];
  isDefault: boolean;
  tabs: LayoutTab[];
};
