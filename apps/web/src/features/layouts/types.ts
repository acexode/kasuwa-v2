import type { ObjectMetadata, RecordRow } from '@/lib/contracts';

export const WIDGET_TYPES = [
  'FIELDS', 'FIELD', 'RICH_TEXT', 'TIMELINE', 'TASKS', 'NOTES', 'FILES', 'EMAILS', 'CALENDAR',
  'RELATED_TABLE', 'CHART', 'IFRAME', 'WORKFLOW_RUNS', 'CUSTOM',
] as const;
export type WidgetType = (typeof WIDGET_TYPES)[number];

export type Grid = { x: number; y: number; w: number; h: number };

export type LayoutWidget = {
  id: string;
  type: WidgetType;
  title: string;
  config: Record<string, unknown>;
  grid: Grid;
  position: number;
  conditionalDisplay?: Record<string, unknown> | null;
};

export type LayoutTab = {
  id: string;
  title: string;
  icon?: string | null;
  layoutMode: 'grid' | 'vertical';
  position: number;
  widgets: LayoutWidget[];
};

export type Layout = {
  id: string;
  name: string;
  type: 'RECORD_PAGE' | 'RECORD_INDEX' | 'DASHBOARD' | 'STANDALONE';
  objectId: string | null;
  recordTypeId: string | null;
  roleIds: string[];
  programmeIds: string[];
  isDefault: boolean;
  tabs: LayoutTab[];
};

/** Everything a widget renderer needs. */
export type WidgetProps = {
  widget: LayoutWidget;
  object: string;
  objectMeta: ObjectMetadata & { fields: NonNullable<ObjectMetadata['fields']> };
  recordId: string;
  record: RecordRow;
  /** True while the layout editor is open: widgets should render a harmless placeholder body. */
  editing?: boolean;
};

export const GRID_COLUMNS = 12;
export const WIDTH_STEPS = [3, 4, 6, 8, 12] as const;

/** Layout body sent to PUT /layouts/:id (ids are regenerated server side). */
export type LayoutInput = {
  name: string;
  type: Layout['type'];
  objectId: string | null;
  recordTypeId: string | null;
  roleIds: string[];
  programmeIds: string[];
  tabs: {
    title: string;
    icon?: string | null;
    layoutMode: 'grid' | 'vertical';
    position: number;
    widgets: Omit<LayoutWidget, 'id'>[];
  }[];
};

export function toInput(l: Layout): LayoutInput {
  return {
    name: l.name, type: l.type, objectId: l.objectId, recordTypeId: l.recordTypeId, roleIds: l.roleIds, programmeIds: l.programmeIds,
    tabs: l.tabs.map((t, ti) => ({
      title: t.title, icon: t.icon, layoutMode: t.layoutMode, position: ti,
      widgets: t.widgets.map((w, wi) => {
        const copy: Partial<LayoutWidget> = { ...w, position: wi };
        delete copy.id;
        return copy as Omit<LayoutWidget, 'id'>;
      }),
    })),
  };
}
