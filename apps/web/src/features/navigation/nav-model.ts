import type { NavItem, NavSection } from '@/shell/registry/nav';

export type ApiNavItem = {
  id: string;
  memberId: string | null;
  parentId: string | null;
  type: 'VIEW' | 'OBJECT' | 'RECORD' | 'DASHBOARD' | 'LINK' | 'FOLDER' | 'SECTION';
  label: string;
  icon: string | null;
  target: Record<string, unknown>;
  position: number;
};
export type ApiNavNode = ApiNavItem & { children: ApiNavNode[] };

export const NAV_SOURCE = 'navigation-api';

/** Where a nav item leads. Returns null for pure containers (SECTION, FOLDER). */
export function hrefFor(item: Pick<ApiNavItem, 'type' | 'target'>, tenant: string): string | null {
  const t = item.target;
  const s = (k: string) => (typeof t[k] === 'string' ? (t[k] as string) : null);
  switch (item.type) {
    case 'OBJECT': return s('objectApiName') ? `/${tenant}/objects/${s('objectApiName')}` : null;
    case 'VIEW': return s('objectApiName') && s('viewId') ? `/${tenant}/objects/${s('objectApiName')}?view=${s('viewId')}` : s('viewId') ? `/${tenant}/views/${s('viewId')}` : null;
    case 'RECORD': return s('object') && s('recordId') ? `/${tenant}/objects/${s('object')}/${s('recordId')}` : null;
    case 'DASHBOARD': return s('dashboardId') ? `/${tenant}/dashboards/${s('dashboardId')}` : null;
    case 'LINK': {
      const url = s('url');
      if (!url) return null;
      return url.startsWith('/') ? `/${tenant}${url}` : url;
    }
    default: return null;
  }
}

export type RegistryProjection = { sections: NavSection[]; items: NavItem[] };

/**
 * Projects the API's nested menu onto the shell's flat registry (section + order + href).
 * - Top-level SECTION / FOLDER items become sections; their descendants become items in that section (nested folders flatten).
 * - Top-level leaf items go to `defaultSection`.
 * - Personal items land in their own "favourites" section.
 */
export function projectNav(
  tenantTree: ApiNavNode[],
  personalTree: ApiNavNode[],
  opts: { defaultSection?: string; favouritesLabelKey?: string } = {},
): RegistryProjection {
  const defaultSection = opts.defaultSection ?? 'objects';
  const sections: NavSection[] = [];
  const items: NavItem[] = [];
  let sectionOrder = 11;

  const toItem = (n: ApiNavNode, section: string, order: number): NavItem | null => {
    if (!hrefFor(n, '_')) return null;
    // Sidebar destinations are already in the built-in menu; listing them again would double them under "More".
    if (typeof n.target.rail === 'string') return null;
    return {
      id: `nav.${n.id}`,
      label: n.label,
      icon: n.icon ?? (n.type === 'RECORD' ? 'star' : undefined),
      // The tenant is only known at render time, so the href is re-derived then.
      href: (tenant) => hrefFor(n, tenant) ?? `/${tenant}`,
      section,
      order,
      match: n.type === 'OBJECT' ? 'prefix' : 'exact',
    };
  };

  const walk = (nodes: ApiNavNode[], section: string, base: number) => {
    let order = base;
    for (const n of nodes) {
      if (n.type === 'FOLDER' || n.type === 'SECTION') walk(n.children, section, order++ * 100);
      else {
        const it = toItem(n, section, order++);
        if (it) items.push(it);
      }
    }
  };

  const leaves = tenantTree.filter((n) => n.type !== 'SECTION' && n.type !== 'FOLDER');
  walk(leaves, defaultSection, 0);
  for (const container of tenantTree.filter((n) => n.type === 'SECTION' || n.type === 'FOLDER')) {
    const id = `nav-section.${container.id}`;
    sections.push({ id, label: container.label, order: sectionOrder++ });
    walk(container.children, id, 0);
  }
  if (personalTree.length) {
    sections.push({ id: 'favourites', labelKey: opts.favouritesLabelKey ?? 'recordPage.nav.favourites', order: 5 });
    walk(personalTree, 'favourites', 0);
  }
  return { sections, items };
}
