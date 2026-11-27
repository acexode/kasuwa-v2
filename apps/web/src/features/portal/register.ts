import { Globe } from 'lucide-react';
import { getTenant } from '@/lib/api';
import { registerCommand } from '@/shell/registry/commands';
import { registerNavItem } from '@/shell/registry/nav';

registerNavItem({ id: 'settings.portals', label: 'Portals', labelKey: 'portal.admin.nav', icon: 'globe', href: (t) => `/${t}/settings/portals`, section: 'settings', order: 140 });
registerCommand({ id: 'settings.portals', label: 'Settings: Portals', group: 'Settings', scope: 'global', icon: Globe, keywords: ['customer portal', 'client portal', 'branding'], run: ({ close, push }) => { close(); push(`/${getTenant()}/settings/portals`); } });
