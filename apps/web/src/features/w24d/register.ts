import { registerCommand } from '@/shell/registry/commands';
import { registerSettingsPage } from '@/features/settings/nav/registry';

// Settings -> Integrations: scheduled warehouse copies and bulk owner transfers (W24-D).
registerSettingsPage({
  group: 'integrations', id: 'data-warehouse', labelKey: 'w24d.nav.dataWarehouse', icon: 'chart-stacked-bar', flag: 'REVENUE_ADMIN',
  href: (t) => `/${t}/settings/data-warehouse`, order: 55,
});

registerCommand({ id: 'w24d.map', label: 'Open field check-in map', keywords: ['visits', 'check-in', 'territory'], group: 'Navigate', scope: 'global', run: ({ push, tenant, close }) => (close(), push(`/${tenant}/map`)) });
