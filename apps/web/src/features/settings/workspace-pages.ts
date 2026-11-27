import { Database, Layers } from 'lucide-react';
import { AbTestsIcon, EmailIcon, ShieldCheckIcon, WebchatIcon } from '@kasuwa/ui';
import { registerSettingsPage } from './nav/registry';

/** Workspace pages added by W5-D (W5-C's table already lists the older ones). Orders 300+ so they follow those. */
const PAGES: [id: string, path: string, icon: typeof EmailIcon, flag?: string][] = [
  ['layout', 'layout', Layers, 'LAYOUTS'],
  ['communication', 'communication', EmailIcon, 'MARKETING_MANAGE'],
  ['translations', 'translations', WebchatIcon, 'DATA_MODEL'],
  ['legal', 'legal', ShieldCheckIcon, 'WORKSPACE'],
  ['lab', 'lab', AbTestsIcon, 'WORKSPACE'],
];
PAGES.forEach(([id, path, icon, flag], i) =>
  registerSettingsPage({ group: 'workspace', id, labelKey: `wsettings.nav.${id}`, icon, flag, href: (t) => `/${t}/settings/${path}`, order: 300 + i }),
);

/** The admin panel link is added by `SettingsPage` once the API confirms the user is an instance admin. */
export const registerAdminPage = () =>
  registerSettingsPage({ group: 'other', id: 'admin', labelKey: 'wsettings.nav.admin', icon: Database, href: (t) => `/${t}/settings/admin`, order: 900 });
