import type { ComponentType } from 'react';
import type { WidgetProps, WidgetType } from './types';

/**
 * WIDGET REGISTRY. A widget type maps to a React component that receives `WidgetProps`.
 *
 *   registerWidget('CALENDAR', CalendarWidget, { label: 'Calendar', icon: 'calendar' });
 *
 * Other streams register their own types (S6: EMAILS, CALENDAR; S2: CHART; S5: WORKFLOW_RUNS). `CUSTOM` widgets are
 * resolved by `config.component` through `registerCustomWidget`. Unregistered types render a neutral placeholder.
 */
export type WidgetMeta = { label: string; icon?: string; /** Config keys the editor shows as text inputs. */ configKeys?: string[] };

/** Custom-widget name used when a CUSTOM widget points at an app front component instead of a named built-in. */
export const FRONT_COMPONENT_WIDGET = 'front-component';

const widgets = new Map<string, { component: ComponentType<WidgetProps>; meta: WidgetMeta }>();
const custom = new Map<string, ComponentType<WidgetProps>>();

export function registerWidget(type: WidgetType, component: ComponentType<WidgetProps>, meta: WidgetMeta): () => void {
  widgets.set(type, { component, meta });
  return () => void widgets.delete(type);
}

export function registerCustomWidget(name: string, component: ComponentType<WidgetProps>): () => void {
  custom.set(name, component);
  return () => void custom.delete(name);
}

export function getWidget(type: string, config?: Record<string, unknown>): ComponentType<WidgetProps> | undefined {
  if (type === 'CUSTOM') {
    const named = custom.get(String(config?.component ?? ''));
    if (named) return named;
    return config?.installationId ? custom.get(FRONT_COMPONENT_WIDGET) : undefined;
  }
  return widgets.get(type)?.component;
}

export const getWidgetMeta = (type: string): WidgetMeta | undefined => widgets.get(type)?.meta;
export const registeredWidgetTypes = (): string[] => [...widgets.keys()];
