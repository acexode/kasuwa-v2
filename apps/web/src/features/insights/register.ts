import { registerCommand } from '@/shell/registry/commands';
import { registerNavItem } from '@/shell/registry/nav';

registerNavItem({ id: 'insights', labelKey: 'insights.nav', icon: 'activity', href: (t) => `/${t}/revenue/insights`, section: 'main', order: 36 });
registerCommand({ id: 'insights.open', label: 'Go to revenue insights', keywords: ['score', 'anomaly', 'data quality', 'ask'], group: 'Navigate', scope: 'global', run: ({ push, tenant, close }) => (close(), push(`/${tenant}/revenue/insights`)) });
registerCommand({ id: 'reports.joined', label: 'Go to joined reports', keywords: ['cross-object', 'report builder'], group: 'Navigate', scope: 'global', run: ({ push, tenant, close }) => (close(), push(`/${tenant}/reports/joined`)) });
