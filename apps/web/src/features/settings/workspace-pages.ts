import { registerSettingsPage } from './nav/registry';

/** Workspace pages added by W5-D (W5-C's table already lists the older ones). Orders 300+ so they follow those. */
const PAGES: [id: string, path: string, icon: string, flag?: string][] = [
  ['layout', 'layout', 'page-layout', 'LAYOUTS'],
  ['communication', 'communication', 'broadcasts', 'MARKETING_MANAGE'],
  ['translations', 'translations', 'translate', 'DATA_MODEL'],
  ['legal', 'legal', 'scale', 'WORKSPACE'],
  ['lab', 'lab', 'ab-tests', 'WORKSPACE'],
];
PAGES.forEach(([id, path, icon, flag], i) =>
  registerSettingsPage({ group: 'workspace', id, labelKey: `wsettings.nav.${id}`, icon, flag, href: (t) => `/${t}/settings/${path}`, order: 300 + i }),
);

/** The admin panel link is added by `SettingsPage` once the API confirms the user is an instance admin. */
export const registerAdminPage = () =>
  registerSettingsPage({ group: 'other', id: 'admin', labelKey: 'wsettings.nav.admin', icon: 'instance-admin', href: (t) => `/${t}/settings/admin`, order: 900 });
