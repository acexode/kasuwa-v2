import { useMemo } from 'react';
import type { LucideIcon } from 'lucide-react';
import { createStore } from '@/shell/registry/store';
import { getNavState, useNavState, type NavItem } from '@/shell/registry/nav';

/**
 * SETTINGS NAVIGATION REGISTRY: feeds the grouped settings sidebar (User / Workspace / Other).
 *
 *   registerSettingsPage({ group: 'workspace', id: 'domains', labelKey: 'domains.nav', icon: Globe,
 *                          href: (t) => `/${t}/settings/domains`, order: 30, flag: 'WORKSPACE' })
 *
 * Re-registering an id replaces it. `label` is a literal fallback; `labelKey` is an absolute next-intl key.
 * `flag` is a permission flag: the page is hidden from users who lack it (the route itself is still guarded by the API).
 * Nav items registered the old way (`registerNavItem` with section 'settings') and pointing under /settings
 * are bridged in automatically, so nothing is lost if a stream has not migrated yet.
 */
export type SettingsGroup = 'user' | 'workspace' | 'other';

export type SettingsPage = {
  group: SettingsGroup;
  id: string;
  label?: string;
  labelKey?: string;
  icon?: string | LucideIcon;
  href: (tenant: string) => string;
  /** Lower first within the group. */
  order?: number;
  flag?: string;
  /** Hide unless the user is an instance admin, an owner, etc. Reserved for callers that compute their own visibility. */
  hidden?: boolean;
  /** 'prefix' (default) stays highlighted on sub-routes; 'exact' only on the exact path. */
  match?: 'exact' | 'prefix';
};

const pages = createStore<ReadonlyMap<string, SettingsPage>>(new Map());

export function registerSettingsPage(p: SettingsPage): () => void {
  pages.set((m) => new Map(m).set(p.id, p));
  return () => pages.set((m) => { const n = new Map(m); n.delete(p.id); return n; });
}

export const SETTINGS_GROUPS: { id: SettingsGroup; labelKey: string }[] = [
  { id: 'user', labelKey: 'settingsNav.groups.user' },
  { id: 'workspace', labelKey: 'settingsNav.groups.workspace' },
  { id: 'other', labelKey: 'settingsNav.groups.other' },
];

const isSettingsHref = (href: string) => /\/settings\/[^/]/.test(href);
const bridged = (n: NavItem): boolean => n.section === 'settings' || (n.section === 'workspace' && n.id !== 'settings');

/** Pure: merge registered pages with bridged legacy nav items, de-duplicated by href. */
export function collectSettingsPages(registered: Iterable<SettingsPage>, navItems: readonly NavItem[], tenant: string): SettingsPage[] {
  const out = [...registered];
  const seen = new Set(out.map((p) => p.href(tenant)));
  for (const n of navItems) {
    if (!bridged(n)) continue;
    const href = n.href(tenant);
    if (!isSettingsHref(href) || seen.has(href)) continue;
    seen.add(href);
    out.push({ group: 'workspace', id: `nav.${n.id}`, label: n.label, labelKey: n.labelKey, icon: n.icon, href: n.href, order: 900 + (n.order ?? 0) });
  }
  return out;
}

export type SettingsGroupView = { group: SettingsGroup; labelKey: string; pages: SettingsPage[] };

/** Pure: filter by permission flags and group/sort for rendering. `flags === null` means "not loaded yet": show everything. */
export function groupSettingsPages(all: SettingsPage[], flags: ReadonlySet<string> | null): SettingsGroupView[] {
  return SETTINGS_GROUPS.map((g) => ({
    group: g.id,
    labelKey: g.labelKey,
    pages: all
      .filter((p) => p.group === g.id && !p.hidden && (!p.flag || !flags || flags.has(p.flag)))
      .sort((a, b) => (a.order ?? 100) - (b.order ?? 100) || a.id.localeCompare(b.id)),
  })).filter((g) => g.pages.length > 0);
}

export const useSettingsPages = (tenant: string) => {
  const reg = pages.use();
  const nav = useNavState();
  return useMemo(() => collectSettingsPages(reg.values(), [...nav.sources.values()].flat(), tenant), [reg, nav, tenant]);
};
export const getSettingsPages = (tenant: string) => collectSettingsPages(pages.get().values(), [...getNavState().sources.values()].flat(), tenant);
