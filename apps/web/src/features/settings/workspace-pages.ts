import { Database, FlaskConical, Globe, Layers, Mail, ShieldCheck } from 'lucide-react';
import { registerSettingsPage } from './nav/registry';

/** Workspace pages added by W5-D (W5-C's table already lists the older ones). Orders 300+ so they follow those. */
const PAGES: [id: string, path: string, icon: typeof Mail, flag?: string][] = [
  ['layout', 'layout', Layers, 'LAYOUTS'],
  ['communication', 'communication', Mail, 'MARKETING_MANAGE'],
  ['translations', 'translations', Globe, 'DATA_MODEL'],
  ['legal', 'legal', ShieldCheck, 'WORKSPACE'],
  ['lab', 'lab', FlaskConical, 'WORKSPACE'],
];
PAGES.forEach(([id, path, icon, flag], i) =>
  registerSettingsPage({ group: 'workspace', id, labelKey: `wsettings.nav.${id}`, icon, flag, href: (t) => `/${t}/settings/${path}`, order: 300 + i }),
);

/** The admin panel link is added by `SettingsPage` once the API confirms the user is an instance admin. */
export const registerAdminPage = () =>
  registerSettingsPage({ group: 'other', id: 'admin', labelKey: 'wsettings.nav.admin', icon: Database, href: (t) => `/${t}/settings/admin`, order: 900 });
