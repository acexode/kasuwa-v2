import { registerNavItem } from '@/shell/registry/nav';

registerNavItem({ id: 'settings.channels', label: 'Channels', labelKey: 'channels.nav', icon: 'link', href: (t) => `/${t}/settings/channels`, section: 'settings', order: 130 });
registerNavItem({ id: 'settings.routing', label: 'Routing', labelKey: 'routing.nav', icon: 'workflow', href: (t) => `/${t}/settings/routing`, section: 'settings', order: 131 });
