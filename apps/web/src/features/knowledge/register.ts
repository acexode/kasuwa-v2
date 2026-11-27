import { registerNavItem } from '@/shell/registry/nav';

registerNavItem({ id: 'knowledge', labelKey: 'knowledge.nav', icon: 'file-text', href: (t) => `/${t}/knowledge`, section: 'main', order: 46 });
