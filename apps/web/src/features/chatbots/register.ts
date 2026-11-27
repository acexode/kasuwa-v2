import { registerNavItem } from '@/shell/registry/nav';

registerNavItem({ id: 'chatbots', labelKey: 'chatbots.nav', icon: 'message', href: (t) => `/${t}/chatbots`, section: 'main', order: 45 });
