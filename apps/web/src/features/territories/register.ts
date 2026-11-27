import { registerCommand } from '@/shell/registry/commands';
import { registerNavItem } from '@/shell/registry/nav';

registerNavItem({ id: 'territories', labelKey: 'territories.nav', icon: 'territory-map', href: (t) => `/${t}/revenue/territories`, section: 'workspace', order: 40 });
registerCommand({ id: 'territories.open', label: 'Go to territories', keywords: ['region', 'assignment'], group: 'Navigate', scope: 'global', run: ({ push, tenant, close }) => (close(), push(`/${tenant}/revenue/territories`)) });
