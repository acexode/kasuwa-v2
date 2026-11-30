import { useMemo } from 'react';
import { IconComponent } from '@kasuwa/ui';
import { createStore } from '@/shell/registry/store';
import { getNavState, useNavState, type NavItem } from '@/shell/registry/nav';

/**
 * SETTINGS NAVIGATION REGISTRY: feeds the grouped settings sidebar (the design's nine groups).
 *
 *   registerSettingsPage({ group: 'workspace', id: 'domains', labelKey: 'domains.nav', icon: Globe,
 *                          href: (t) => `/${t}/settings/domains`, order: 30, flag: 'WORKSPACE' })
 *
 * Re-registering an id replaces it. `label` is a literal fallback; `labelKey` is an absolute next-intl key.
 * `flag` is a permission flag: the page is hidden from users who lack it (the route itself is still guarded by the API).
 * Nav items registered the old way (`registerNavItem` with section 'settings') and pointing under /settings
 * are bridged in automatically, so nothing is lost if a stream has not migrated yet.
 */
export type SettingsGroup = 'you' | 'workspace' | 'data' | 'channels' | 'layouts' | 'ai' | 'integrations' | 'compliance' | 'instance-admin';

export type SettingsPage = {
  group: SettingsGroup;
  id: string;
  label?: string;
  labelKey?: string;
  icon?: string | IconComponent;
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

/** The design's nine groups, in order. Labels and one-line descriptions live in settingsNav.groups.<id> and settingsNav.groupDesc.<id>. */
export const SETTINGS_GROUPS: { id: SettingsGroup; labelKey: string; descKey: string }[] = (
  ['you', 'workspace', 'data', 'channels', 'layouts', 'ai', 'integrations', 'compliance', 'instance-admin'] as const
).map((id) => ({ id, labelKey: `settingsNav.groups.${id}`, descKey: `settingsNav.groupDesc.${id}` }));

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

export type SettingsGroupView = { group: SettingsGroup; labelKey: string; descKey: string; pages: SettingsPage[] };

/** Pure: filter by permission flags and group/sort for rendering. `flags === null` means "not loaded yet": show everything. */
export function groupSettingsPages(all: SettingsPage[], flags: ReadonlySet<string> | null): SettingsGroupView[] {
  return SETTINGS_GROUPS.map((g) => ({
    group: g.id,
    labelKey: g.labelKey,
    descKey: g.descKey,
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

/**
 * Pages that need the user's attention get an amber dot in the sidebar (and their group does while collapsed).
 * A page, or a headless component mounted by the shell, calls `setSettingsAttention('security', true)`.
 */
const attention = createStore<ReadonlySet<string>>(new Set());
export function setSettingsAttention(id: string, on: boolean): void {
  if (attention.get().has(id) === on) return;
  attention.set((s) => { const n = new Set(s); if (on) n.add(id); else n.delete(id); return n; });
}
export const useSettingsAttention = (): ReadonlySet<string> => attention.use();
