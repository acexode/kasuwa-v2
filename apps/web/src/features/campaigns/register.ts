import { registerNavItem } from '@/shell/registry/nav';

registerNavItem({ id: 'campaigns', labelKey: 'campaigns.nav', icon: 'queue-line', href: (t) => `/${t}/campaigns`, section: 'main', order: 40 });
