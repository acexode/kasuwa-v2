import { registerNavItem } from '@/shell/registry/nav';

registerNavItem({ id: 'campaign-reports', labelKey: 'campaignReports.nav', icon: 'pie-chart', href: (t) => `/${t}/campaign-reports`, section: 'main', order: 41 });
registerNavItem({ id: 'migration', labelKey: 'migration.nav', icon: 'arrow-right-left', href: (t) => `/${t}/migration`, section: 'main', order: 99 });
