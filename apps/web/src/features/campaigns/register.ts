import { registerNavItem } from '@/shell/registry/nav';

registerNavItem({ id: 'campaigns', labelKey: 'campaigns.nav', icon: 'campaigns', href: (t) => `/${t}/campaigns`, section: 'main', order: 40 });
