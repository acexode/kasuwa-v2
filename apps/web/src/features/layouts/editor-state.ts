import { createStore } from '@/shell/registry/store';
import { GRID_COLUMNS, WIDTH_STEPS, type Layout, type LayoutTab, type LayoutWidget, type WidgetType } from './types';

/**
 * Draft state of the layout editor. A module-level store (not component state) because the widget configuration
 * lives in a side panel, which is mounted by the shell, outside the editor's component tree.
 */
export type EditorState = { draft: Layout | null; activeTabId: string | null; selectedWidgetId: string | null };

export const editorStore = createStore<EditorState>({ draft: null, activeTabId: null, selectedWidgetId: null });

let seq = 0;
const tmpId = (p: string) => `new-${p}-${Date.now().toString(36)}-${++seq}`;

export function startEditing(layout: Layout, activeTabId?: string) {
  const draft = structuredClone(layout);
  editorStore.set({ draft, activeTabId: activeTabId ?? draft.tabs[0]?.id ?? null, selectedWidgetId: null });
}

export function stopEditing() {
  editorStore.set({ draft: null, activeTabId: null, selectedWidgetId: null });
}

function mutate(fn: (d: Layout, s: EditorState) => void) {
  editorStore.set((s) => {
    if (!s.draft) return s;
    const draft = structuredClone(s.draft);
    const next = { ...s, draft };
    fn(draft, next);
    return next;
  });
}

const withTab = (d: Layout, id: string | null, fn: (t: LayoutTab) => void) => {
  const t = d.tabs.find((x) => x.id === id);
  if (t) fn(t);
};

export function addTab(title: string) {
  mutate((d, s) => {
    const t: LayoutTab = { id: tmpId('tab'), title, layoutMode: 'vertical', position: d.tabs.length, widgets: [] };
    d.tabs.push(t);
    s.activeTabId = t.id;
  });
}

export function renameTab(id: string, title: string) {
  mutate((d) => withTab(d, id, (t) => void (t.title = title)));
}

export function removeTab(id: string) {
  mutate((d, s) => {
    d.tabs = d.tabs.filter((t) => t.id !== id);
    if (s.activeTabId === id) s.activeTabId = d.tabs[0]?.id ?? null;
  });
}

export function moveTab(id: string, dir: -1 | 1) {
  mutate((d) => {
    const i = d.tabs.findIndex((t) => t.id === id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= d.tabs.length) return;
    [d.tabs[i], d.tabs[j]] = [d.tabs[j]!, d.tabs[i]!];
  });
}

export function setActiveTab(id: string) {
  editorStore.set((s) => ({ ...s, activeTabId: id }));
}

export function addWidget(tabId: string, type: WidgetType, title: string) {
  mutate((d, s) => {
    withTab(d, tabId, (t) => {
      const w: LayoutWidget = { id: tmpId('widget'), type, title, config: {}, grid: { x: 0, y: t.widgets.length * 6, w: GRID_COLUMNS, h: 6 }, position: t.widgets.length };
      t.widgets.push(w);
      s.selectedWidgetId = w.id;
    });
  });
}

export function removeWidget(tabId: string, widgetId: string) {
  mutate((d, s) => {
    withTab(d, tabId, (t) => void (t.widgets = t.widgets.filter((w) => w.id !== widgetId)));
    if (s.selectedWidgetId === widgetId) s.selectedWidgetId = null;
  });
}

export function updateWidget(widgetId: string, patch: Partial<Pick<LayoutWidget, 'title' | 'config' | 'conditionalDisplay'>>) {
  mutate((d) => {
    for (const t of d.tabs) for (const w of t.widgets) if (w.id === widgetId) Object.assign(w, patch);
  });
}

/** Moves `widgetId` so it sits at `index` in its tab (drag and drop, keyboard). */
export function moveWidget(tabId: string, widgetId: string, index: number) {
  mutate((d) => {
    withTab(d, tabId, (t) => {
      const from = t.widgets.findIndex((w) => w.id === widgetId);
      if (from < 0) return;
      const [w] = t.widgets.splice(from, 1);
      t.widgets.splice(Math.max(0, Math.min(index, t.widgets.length)), 0, w!);
    });
  });
}

/** Width in grid columns, snapped to the allowed steps. */
export function snapWidth(w: number): number {
  return WIDTH_STEPS.reduce((best, s) => (Math.abs(s - w) < Math.abs(best - w) ? s : best), WIDTH_STEPS[0] as number);
}

export function resizeWidget(widgetId: string, size: { w?: number; h?: number }) {
  mutate((d) => {
    for (const t of d.tabs) {
      for (const w of t.widgets) {
        if (w.id !== widgetId) continue;
        if (size.w !== undefined) w.grid = { ...w.grid, w: snapWidth(size.w) };
        if (size.h !== undefined) w.grid = { ...w.grid, h: Math.max(2, Math.min(40, Math.round(size.h))) };
      }
    }
  });
}

export function selectWidget(id: string | null) {
  editorStore.set((s) => ({ ...s, selectedWidgetId: id }));
}

export const useEditorState = () => editorStore.use();

/** Who the layout applies to (empty roles/programmes mean everyone; no record type means all types). */
export type LayoutAssignment = Partial<Pick<Layout, 'name' | 'roleIds' | 'programmeIds' | 'recordTypeId'>>;

export function setAssignment(patch: LayoutAssignment) {
  mutate((d) => void Object.assign(d, patch));
}
