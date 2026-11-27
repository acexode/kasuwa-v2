import { Blocks } from 'lucide-react';
import { StoreIcon } from '@kasuwa/ui';
import { registerCommand } from '@/shell/registry/commands';
import { registerNavItem } from '@/shell/registry/nav';

registerNavItem({ id: 'apps', label: 'Apps', labelKey: 'apps.navLabel', icon: 'puzzle', href: (t) => `/${t}/settings/apps`, section: 'workspace', order: 105 });
registerNavItem({ id: 'marketplace', label: 'Marketplace', labelKey: 'marketplace.title', icon: 'marketplace', href: (t) => `/${t}/marketplace`, section: 'workspace', order: 106 });

registerCommand({
  id: 'apps.installed', label: 'Open installed apps', group: 'Navigate', scope: 'global', icon: Blocks, keywords: ['apps', 'integrations', 'extensions'],
  run: ({ tenant, push, close }) => { close(); if (tenant) push(`/${tenant}/settings/apps`); },
});
registerCommand({
  id: 'apps.marketplace', label: 'Open marketplace', group: 'Navigate', scope: 'global', icon: StoreIcon, keywords: ['apps', 'install', 'marketplace'],
  run: ({ tenant, push, close }) => { close(); if (tenant) push(`/${tenant}/marketplace`); },
});
