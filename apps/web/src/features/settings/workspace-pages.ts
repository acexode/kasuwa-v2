import { registerSettingsPage } from './registry';

/** Workspace settings pages owned by W5-D. Orders 200+ so they group after the access pages (100-199). */
const PAGES: [id: string, path: string, icon: string, flag?: string][] = [
  ['general', 'general', 'building', 'WORKSPACE'],
  ['layout', 'layout', 'layers', 'LAYOUTS'],
  ['communication', 'communication', 'mail', 'MARKETING_MANAGE'],
  ['translations', 'translations', 'globe', 'DATA_MODEL'],
  ['legal', 'legal', 'shield', 'WORKSPACE'],
  ['lab', 'lab', 'zap', 'WORKSPACE'],
];
PAGES.forEach(([id, path, icon, flag], i) =>
  registerSettingsPage({ id, group: 'workspace', labelKey: `wsettings.nav.${id}`, icon, path, order: 200 + i, flag }),
);
registerSettingsPage({ id: 'admin', group: 'other', labelKey: 'wsettings.nav.admin', icon: 'database', path: 'admin', order: 900, instanceAdminOnly: true }, false);
