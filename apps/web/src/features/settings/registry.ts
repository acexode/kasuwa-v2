import { registerNavItem } from '@/shell/registry/nav';

/**
 * Local settings-page registry (W5-D). Mirrors the shape W5-C's grouped settings navigation expects, so switching over
 * means replacing `registerSettingsPage` with the shared one. Each page also becomes a sidebar item in the `settings` section.
 */
export type SettingsGroup = 'user' | 'workspace' | 'other';
export type SettingsPageDef = {
  id: string;
  group: SettingsGroup;
  /** Key in the `wsettings` catalog (absolute: 'wsettings.nav.general'). */
  labelKey: string;
  icon: string;
  /** Path below `/<tenant>/settings`. */
  path: string;
  order: number;
  /** Permission flag needed to change the page (checked by the API; the sidebar shows the page regardless). */
  flag?: string;
  instanceAdminOnly?: boolean;
};

const pages: SettingsPageDef[] = [];
export const listSettingsPages = (): readonly SettingsPageDef[] => pages;

export function registerSettingsPage(def: SettingsPageDef, nav = true): void {
  if (pages.some((p) => p.id === def.id)) return;
  pages.push(def);
  if (nav && !def.instanceAdminOnly) {
    registerNavItem({ id: `settings.${def.id}`, labelKey: def.labelKey, icon: def.icon, href: (t) => `/${t}/settings/${def.path}`, section: 'settings', order: def.order });
  }
}
