import { registerCommand } from '@/shell/registry/commands';
import { registerNavItem } from '@/shell/registry/nav';

registerNavItem({ id: 'forecast', labelKey: 'forecasting.nav', icon: 'forecast', href: (t) => `/${t}/revenue/forecast`, section: 'main', order: 35 });
registerCommand({ id: 'forecast.open', label: 'Go to forecast', keywords: ['quota', 'attainment', 'revenue'], group: 'Navigate', scope: 'global', run: ({ push, tenant, close }) => (close(), push(`/${tenant}/revenue/forecast`)) });
