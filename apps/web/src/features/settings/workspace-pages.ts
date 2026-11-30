import { registerSettingsPage, type SettingsGroup } from './nav/registry';

/** Workspace pages added by W5-D (W5-C's table already lists the older ones). Orders 300+ so they follow those. */
const PAGES: [group: SettingsGroup, id: string, path: string, icon: string, flag?: string][] = [
  ['layouts', 'layout', 'layout', 'page-layout', 'LAYOUTS'],
  ['channels', 'communication', 'communication', 'broadcasts', 'MARKETING_MANAGE'],
  ['data', 'translations', 'translations', 'translate', 'DATA_MODEL'],
  ['compliance', 'legal', 'legal', 'scale', 'WORKSPACE'],
  ['workspace', 'lab', 'lab', 'ab-tests', 'WORKSPACE'],
];
PAGES.forEach(([group, id, path, icon, flag], i) =>
  registerSettingsPage({ group, id, labelKey: `settingsNav.pages.${id}`, icon, flag, href: (t) => `/${t}/settings/${path}`, order: id === 'communication' ? -1 : 300 + i }),
);

/** The admin panel link is added by `SettingsPage` once the API confirms the user is an instance admin. */
export const registerAdminPage = () =>
  registerSettingsPage({ group: 'instance-admin', id: 'admin', labelKey: 'settingsNav.pages.admin', icon: 'instance-admin', href: (t) => `/${t}/settings/admin`, order: 900 });
