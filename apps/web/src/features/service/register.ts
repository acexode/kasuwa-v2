import { getTenant } from '@/lib/api';
import { registerCommand } from '@/shell/registry/commands';
import { registerNavItem } from '@/shell/registry/nav';

registerNavItem({ id: 'service', labelKey: 'service.nav', icon: 'lifebuoy', href: (t) => `/${t}/service`, section: 'main', order: 45 });
registerCommand({
  id: 'service.tickets',
  label: 'Go to tickets',
  keywords: ['support', 'cases', 'helpdesk'],
  group: 'Navigate',
  scope: 'global',
  run: ({ push, close }) => {
    close();
    push(`/${getTenant() ?? ''}/service`);
  },
});
