import type { ComponentType } from 'react';
import { createStore } from './store';

/**
 * SIDE-PANEL REGISTRY: features register pages, anyone opens them.
 *
 *   registerSidePanelPage<{ id: string }>({
 *     id: 'record',                                   // unique, namespaced by feature
 *     title: (p) => `Person ${p.id}`,                 // or a string
 *     load: () => import('./record-panel'),           // default export = component (lazy; keeps shell JS small)
 *     fullPage: (p, tenant) => `/${tenant}/objects/person/${p.id}`,   // enables the "expand" button
 *   });
 *   openSidePanel('record', { id });   // pushes onto the stack; Back pops; Esc closes
 */
export type SidePanelPage<P = unknown> = {
  id: string;
  title: string | ((props: P) => string);
  load: () => Promise<{ default: ComponentType<P> }>;
  fullPage?: (props: P, tenant: string) => string;
};

export type PanelEntry = { pageId: string; props: unknown; key: number };

const pages = new Map<string, SidePanelPage<never>>();
const stack = createStore<readonly PanelEntry[]>([]);
let seq = 0;

export function registerSidePanelPage<P = Record<string, never>>(page: SidePanelPage<P>): () => void {
  pages.set(page.id, page as unknown as SidePanelPage<never>);
  return () => void (pages.get(page.id) === (page as unknown) && pages.delete(page.id));
}

export const getSidePanelPage = (id: string) => pages.get(id) as SidePanelPage<unknown> | undefined;

/** Push a page. If the top of the stack is the same page, its props are replaced instead. */
export function openSidePanel(pageId: string, props: unknown = {}) {
  if (!pages.has(pageId)) console.warn(`[side-panel] unknown page "${pageId}"`);
  stack.set((s) => [...s, { pageId, props, key: ++seq }]);
}
/** Swap the top page's props in place (e.g. prev/next record) without growing the Back stack. */
export function replaceSidePanel(pageId: string, props: unknown = {}) {
  stack.set((s) => (s.length ? [...s.slice(0, -1), { pageId, props, key: s[s.length - 1]!.key }] : s));
}
export const sidePanelBack = () => stack.set((s) => s.slice(0, -1));
export const closeSidePanel = () => stack.set([]);
export const useSidePanelStack = () => stack.use();
export const getSidePanelStack = () => stack.get();
