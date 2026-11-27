import { registerNavItem } from '@/shell/registry/nav';

/**
 * Sitemap places that had no sidebar entry of their own: the marketing pages (the hub lists each one) and the two settings
 * pages the sitemap moves into hubs. They open the routes that already exist.
 */
const MARKETING: [id: string, path: string, icon: string, labelKey: string][] = [
  ['segments', 'segments', 'segments', 'segments'],
  ['journeys', 'journeys', 'journeys', 'journeys'],
  ['broadcasts', 'broadcasts', 'broadcasts', 'broadcasts'],
  ['sequences', 'sequences', 'sequences', 'sequences'],
  ['forms', 'forms', 'forms', 'formsPages'],
  ['events', 'events', 'events', 'events'],
  ['ab-tests', 'ab-tests', 'ab-tests', 'experiments'],
  ['attribution', 'attribution', 'attribution-nodes', 'attribution'],
];
MARKETING.forEach(([id, path, icon, labelKey], i) =>
  registerNavItem({ id: `marketing.${id}`, labelKey: `shell.rail.${labelKey}`, icon, href: (t) => `/${t}/marketing/${path}`, section: 'main', order: 50 + i }),
);

registerNavItem({ id: 'settings.scripts', labelKey: 'shell.rail.scripts', icon: 'script-doc', href: (t) => `/${t}/settings/scripts`, section: 'settings', order: 170 });
registerNavItem({ id: 'settings.blueprint', labelKey: 'shell.rail.blueprints', icon: 'blueprint-flow', href: (t) => `/${t}/settings/blueprint`, section: 'settings', order: 171 });
