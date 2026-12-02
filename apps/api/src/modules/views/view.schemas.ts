import { z } from 'zod';

export const VIEW_TYPES = ['TABLE', 'KANBAN', 'CALENDAR', 'LIST', 'MAP'] as const;
export const VISIBILITIES = ['PRIVATE', 'SHARED'] as const;
export type ViewType = (typeof VIEW_TYPES)[number];

const uuid = z.string().uuid();

export const SharedWithSchema = z.object({
  roles: z.array(uuid).default([]),
  teams: z.array(uuid).default([]),
  programmes: z.array(uuid).default([]),
});
export type SharedWith = z.infer<typeof SharedWithSchema>;

export const SortSchema = z.object({ field: z.string().min(1), dir: z.enum(['asc', 'desc']) });

export const GroupBySchema = z.object({
  field: z.string().min(1),
  granularity: z.enum(['day', 'week', 'month', 'quarter', 'year', 'dayOfWeek', 'monthOfYear']).optional(),
  order: z.enum(['position', 'asc', 'desc']).default('position'),
  hidden: z.array(z.string()).default([]),
});

export const ViewSettingsSchema = z
  .object({
    kanbanField: z.string().optional(),
    kanbanAggregate: z.object({ op: z.string(), field: z.string().optional() }).optional(),
    kanbanWipLimits: z.record(z.string().min(1).max(120), z.number().int().min(1).max(100000)).optional(),
    calendarStartField: z.string().optional(),
    calendarEndField: z.string().optional(),
    calendarLayout: z.enum(['day', 'week', 'month']).optional(),
    hideEmptyGroups: z.boolean().optional(),
    groupsAsTabs: z.boolean().optional(),
    compact: z.boolean().optional(),
    titleField: z.string().optional(),
  })
  .passthrough();

export const ViewFieldInputSchema = z.object({
  fieldId: uuid,
  position: z.number().default(0),
  width: z.number().int().min(40).max(1200).nullable().optional(),
  isVisible: z.boolean().default(true),
  aggregateOp: z.string().nullable().optional(),
});
export type ViewFieldInput = z.infer<typeof ViewFieldInputSchema>;

// The filter is validated structurally by the records API; here we only require a JSON object.
const FilterJson = z.record(z.string(), z.unknown());

export const CreateViewSchema = z.object({
  objectId: uuid,
  name: z.string().trim().min(1).max(120),
  type: z.enum(VIEW_TYPES).default('TABLE'),
  icon: z.string().max(60).nullish(),
  visibility: z.enum(VISIBILITIES).default('SHARED'),
  sharedWith: SharedWithSchema.optional(),
  filter: FilterJson.default({}),
  sorts: z.array(SortSchema).default([]),
  groupBy: z.array(GroupBySchema).max(2).default([]),
  settings: ViewSettingsSchema.default({}),
  fields: z.array(ViewFieldInputSchema).optional(),
});
export type CreateViewInput = z.infer<typeof CreateViewSchema>;

// No defaults here: an absent key must stay absent so a PATCH never resets other properties.
export const UpdateViewSchema = z.object({
  name: z.string().trim().min(1).max(120),
  type: z.enum(VIEW_TYPES),
  icon: z.string().max(60).nullish(),
  visibility: z.enum(VISIBILITIES),
  sharedWith: SharedWithSchema,
  filter: FilterJson,
  sorts: z.array(SortSchema),
  groupBy: z.array(GroupBySchema).max(2),
  settings: ViewSettingsSchema,
  fields: z.array(ViewFieldInputSchema),
}).partial();
export type UpdateViewInput = z.infer<typeof UpdateViewSchema>;

export const ReorderSchema = z.object({ ids: z.array(uuid).min(1) });

export const FavouriteSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('VIEW'), viewId: uuid, folder: z.string().max(80).nullish() }),
  z.object({ kind: z.literal('RECORD'), objectId: uuid, recordId: uuid, folder: z.string().max(80).nullish() }),
]);
export type FavouriteInput = z.infer<typeof FavouriteSchema>;
