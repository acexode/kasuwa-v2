import { registerCommand } from '@/shell/registry/commands';
import { registerNavItem } from '@/shell/registry/nav';
import { registerSettingsPage } from '@/features/settings/nav/registry';

registerNavItem({ id: 'forecast', labelKey: 'forecasting.nav', icon: 'forecast', href: (t) => `/${t}/revenue/forecast`, section: 'main', order: 35 });
registerCommand({ id: 'forecast.open', label: 'Go to forecast', keywords: ['quota', 'attainment', 'revenue'], group: 'Navigate', scope: 'global', run: ({ push, tenant, close }) => (close(), push(`/${tenant}/revenue/forecast`)) });

registerSettingsPage({ group: 'data', id: 'forecasting', labelKey: 'forecasting.settings.title', icon: 'forecast', flag: 'REVENUE_ADMIN', href: (t) => `/${t}/settings/forecasting`, order: 31 });
