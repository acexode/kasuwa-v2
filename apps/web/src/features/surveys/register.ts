import { registerNavItem } from '@/shell/registry/nav';

registerNavItem({ id: 'surveys', labelKey: 'surveys.nav', icon: 'surveys', href: (t) => `/${t}/surveys`, section: 'main', order: 47 });
