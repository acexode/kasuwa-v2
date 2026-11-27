import { registerNavItem, registerNavSection } from '@/shell/registry/nav';
import { registerSidePanelPage } from '@/shell/registry/side-panels';
import type { SharePanelProps } from './security/share-panel';

registerNavSection({ id: 'settings', label: 'Settings', labelKey: 'access.nav.section', order: 30 });

const items: [string, string, string][] = [
  ['members', 'users', 'members'],
  ['teams', 'users', 'teams'],
  ['roles', 'shield', 'roles'],
  ['security', 'lock', 'security'],
  ['workspace', 'building', 'workspace'],
  ['profile', 'user', 'profile'],
  ['api-keys', 'key', 'api-keys'],
];
items.forEach(([id, icon, path], i) =>
  registerNavItem({ id: `settings.${id}`, label: id, labelKey: `access.nav.${id}`, icon, href: (t) => `/${t}/settings/${path}`, section: 'settings', order: 100 + i }),
);

// Record "Share" panel: openSidePanel('share', { objectId, recordId }).
registerSidePanelPage<SharePanelProps>({ id: 'share', title: 'Share', load: () => import('./security/share-panel') });
