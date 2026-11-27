import { useSyncExternalStore } from 'react';
import type { Filter } from '@/lib/contracts';
import { createStore } from '@/shell/registry/store';

/** What the user is looking at on an index page. Published by the page, read by Ask AI. */
export type AiViewContext = {
  object: string;
  /** Plural label, e.g. "Opportunities". */
  objectLabel?: string;
  viewId?: string;
  name?: string;
  filter?: Filter;
  sort?: unknown;
  search?: string;
  /** Rows the view shows. */
  count?: number;
};
export type AiSelectionContext = { object: string; objectLabel?: string; ids: string[] };
export type AiContext = { view?: AiViewContext; selection?: AiSelectionContext };

/** The API accepts at most this many selected ids. */
export const SELECTION_CAP = 500;

const live = createStore<AiContext>({});

/** Index pages call this whenever their view or selection changes; it returns a cleanup. */
export function publishAiContext(next: AiContext): () => void {
  live.set({
    view: next.view,
    selection: next.selection ? { ...next.selection, ids: next.selection.ids.slice(0, SELECTION_CAP) } : undefined,
  });
  return () => live.set({});
}
export const getAiContext = () => live.get();
export const useLiveAiContext = (): AiContext => useSyncExternalStore(live.subscribe, live.get, live.get);

/**
 * Lets the chat change the unsaved filter of the page that published the context.
 * `apply` returns a function that restores the previous filter (the Undo toast).
 */
export type FilterApplier = { object: string; apply: (filter: Filter) => () => void };
let applier: FilterApplier | null = null;
export function registerFilterApplier(a: FilterApplier): () => void {
  applier = a;
  return () => {
    if (applier === a) applier = null;
  };
}
export const getFilterApplier = () => applier;
