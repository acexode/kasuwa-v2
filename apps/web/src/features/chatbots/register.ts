import { registerNavItem } from '@/shell/registry/nav';

registerNavItem({ id: 'chatbots', labelKey: 'chatbots.nav', icon: 'chatbots', href: (t) => `/${t}/chatbots`, section: 'main', order: 45 });
