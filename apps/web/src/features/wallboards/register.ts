import { registerCommand } from '@/shell/registry/commands';
import { registerNavItem } from '@/shell/registry/nav';

registerNavItem({ id: 'wallboards', labelKey: 'wallboards.nav', icon: 'wallboard', href: (t) => `/${t}/wallboards`, section: 'main', order: 47 });
registerCommand({ id: 'wallboards.open', label: 'Wallboards', keywords: ['realtime', 'queue', 'tv'], scope: 'global', group: 'Navigate', run: ({ push, tenant, close }) => { if (tenant) push(`/${tenant}/wallboards`); close(); } });
