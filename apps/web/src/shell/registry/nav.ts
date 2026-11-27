import type { LucideIcon } from 'lucide-react';
import { createStore } from './store';

/**
 * NAV REGISTRY: feeds the sidebar (and the mobile bottom bar).
 *
 *   registerNavItem({ id: 'inbox', label: 'Inbox', labelKey: 'nav.inbox', icon: 'inbox', href: (t) => `/${t}/inbox`, section: 'main', order: 20 })
 *
 * Data-driven nav (S4) uses `setNavSource('navigation-api', items)` which replaces every item that source owns.
 * `label` is a literal fallback; `labelKey` is an i18n key (next-intl, absolute: 'nav.inbox'). Prefer labelKey.
 * `icon` is a name from the kit's ICON_MAP (metadata-friendly) or a lucide component.
 */
export type NavItem = {
  id: string;
  label?: string;
  labelKey?: string;
  icon?: string | LucideIcon;
  href: (tenant: string) => string;
  section: string;
  /** Lower first. */
  order?: number;
  /** 'prefix' (default) highlights for sub-routes; 'exact' only on the exact path. */
  match?: 'exact' | 'prefix';
  /** Show in the mobile bottom bar (max 5 shown, by order). */
  mobile?: boolean;
  badge?: number;
  /** The count needs action: the rail shows it as a champagne pill with a dot instead of a plain number. */
  attention?: boolean;
  /** Pin the item to a rail hub (see navigation/hubs.ts); unset items are placed by id. */
  hub?: string;
};

export type NavSection = { id: string; label?: string; labelKey?: string; order: number };

type NavState = { sources: ReadonlyMap<string, readonly NavItem[]>; sections: ReadonlyMap<string, NavSection> };

const nav = createStore<NavState>({
  sources: new Map(),
  sections: new Map<string, NavSection>([
    ['main', { id: 'main', order: 0 }],
    ['objects', { id: 'objects', labelKey: 'nav.sections.objects', order: 10 }],
    ['workspace', { id: 'workspace', labelKey: 'nav.sections.workspace', order: 20 }],
  ]),
});

export function registerNavSection(s: NavSection) {
  nav.set((st) => ({ ...st, sections: new Map(st.sections).set(s.id, s) }));
}

/** Replace all items owned by `source`. */
export function setNavSource(source: string, items: NavItem[]) {
  nav.set((st) => ({ ...st, sources: new Map(st.sources).set(source, items) }));
}

/** Add one item (owned by the 'static' source). Returns an unregister function. */
export function registerNavItem(item: NavItem): () => void {
  const cur = nav.get().sources.get('static') ?? [];
  setNavSource('static', [...cur.filter((i) => i.id !== item.id), item]);
  return () => setNavSource('static', (nav.get().sources.get('static') ?? []).filter((i) => i !== item));
}

export type NavGroup = { section: NavSection; items: NavItem[] };

export function groupNav(st: NavState): NavGroup[] {
  const all = [...st.sources.values()].flat();
  return [...st.sections.values()]
    .sort((a, b) => a.order - b.order)
    .map((section) => ({
      section,
      items: all.filter((i) => i.section === section.id).sort((a, b) => (a.order ?? 100) - (b.order ?? 100)),
    }))
    .filter((g) => g.items.length > 0);
}

export const useNavState = () => nav.use();
export const getNavState = () => nav.get();
