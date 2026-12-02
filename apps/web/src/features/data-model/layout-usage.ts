import type { Layout, LayoutWidget } from '@/features/layouts/types';

const listed = (w: LayoutWidget): string[] | null => (Array.isArray(w.config.fields) ? (w.config.fields as string[]) : null);
const sectionFields = (w: LayoutWidget): string[] =>
  Array.isArray(w.config.sections) ? (w.config.sections as { fields?: unknown }[]).flatMap((s) => (Array.isArray(s?.fields) ? (s.fields as string[]) : [])) : [];

/** True when the record page of this layout shows the field: an "all fields" card, a card listing it, or a single-field widget. */
export function layoutShowsField(l: Layout, apiName: string): boolean {
  return l.tabs.some((t) => t.widgets.some((w) => {
    if (w.type === 'FIELD') return w.config.fieldApiName === apiName;
    if (w.type !== 'FIELDS') return false;
    const own = listed(w);
    return own === null ? true : own.includes(apiName) || sectionFields(w).includes(apiName);
  }));
}

/** How many of the object's page layouts show the field. */
export function countLayoutsShowing(layouts: Layout[], apiName: string): number {
  return layouts.filter((l) => layoutShowsField(l, apiName)).length;
}

/**
 * Layouts that need a change for the new field to appear: those whose field cards all list fields by hand.
 * The field goes on the first such card. Layouts that already show it (including "all fields" ones) are left alone.
 */
export function addFieldToLayouts(layouts: Layout[], apiName: string): Layout[] {
  const out: Layout[] = [];
  for (const l of layouts) {
    if (layoutShowsField(l, apiName)) continue;
    let done = false;
    const tabs = l.tabs.map((t) => ({
      ...t,
      widgets: t.widgets.map((w) => {
        if (done || w.type !== 'FIELDS' || !listed(w)) return w;
        done = true;
        return { ...w, config: { ...w.config, fields: [...listed(w)!, apiName] } };
      }),
    }));
    if (done) out.push({ ...l, tabs });
  }
  return out;
}
