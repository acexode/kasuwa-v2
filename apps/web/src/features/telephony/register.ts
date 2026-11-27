import { registerCustomWidget } from '@/features/layouts/widget-registry';
import { registerCommand } from '@/shell/registry/commands';
import { registerNavItem } from '@/shell/registry/nav';
import { registerSidePanelPage } from '@/shell/registry/side-panels';
import { CallHistoryWidget } from './call-history-widget';

registerNavItem({ id: 'calls', labelKey: 'telephony.nav', icon: 'phone', href: (t) => `/${t}/calls`, section: 'main', order: 45 });
registerCommand({ id: 'telephony.dial', label: 'Call number…', keywords: ['phone', 'dial', 'call'], scope: 'global', group: 'Create', run: ({ push, tenant, close }) => { if (tenant) push(`/${tenant}/calls`); close(); } });
registerCommand({ id: 'telephony.settings', label: 'Telephony settings', keywords: ['dialler', 'dispositions'], scope: 'global', group: 'Navigate', run: ({ push, tenant, close }) => { if (tenant) push(`/${tenant}/settings/telephony`); close(); } });
registerSidePanelPage<{ url: string }>({ id: 'telephony.softphone', title: 'Softphone', load: () => import('./softphone-panel') });
// Record pages: add a CUSTOM widget with config { component: 'call-history' }.
registerCustomWidget('call-history', CallHistoryWidget);
