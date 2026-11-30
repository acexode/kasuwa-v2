import { Gavel } from 'lucide-react';
import { ShieldCheckIcon } from '@kasuwa/ui';
import { getTenant } from '@/lib/api';
import { registerCustomWidget } from '@/features/layouts/widget-registry';
import { registerCommand } from '@/shell/registry/commands';
import { registerNavItem } from '@/shell/registry/nav';
import { ConsentWidget } from './consent-widget';

// Contact record page: add a CUSTOM widget with config { component: 'consent' } to the person layout.
registerCustomWidget('consent', ConsentWidget);

registerNavItem({ id: 'settings.compliance', label: 'Compliance', labelKey: 'compliance.nav', icon: 'shield', href: (t) => `/${t}/settings/compliance`, section: 'settings', order: 160 });

const go = (path: string) => ({ push, close }: { push: (h: string) => void; close: () => void }) => {
  close();
  push(`/${getTenant()}${path}`);
};
registerCommand({ id: 'settings.compliance', label: 'Settings: Compliance and data protection', keywords: ['consent', 'dnd', 'retention', 'legal hold', 'encryption', 'dpa'], group: 'Settings', scope: 'global', icon: ShieldCheckIcon, run: go('/settings/compliance') });
registerCommand({ id: 'settings.legal-holds', label: 'Settings: Legal holds', keywords: ['litigation', 'hold'], group: 'Settings', scope: 'global', icon: Gavel, run: go('/settings/compliance/retention') });
registerCommand({ id: 'settings.dnd', label: 'Settings: Do not disturb', keywords: ['dnd', 'ncc', 'opt out', 'stop'], group: 'Settings', scope: 'global', icon: ShieldCheckIcon, run: go('/settings/compliance/dnd') });
registerCommand({ id: 'settings.audit', label: 'Settings: Audit log', keywords: ['audit', 'history', 'who changed'], group: 'Settings', scope: 'global', icon: ShieldCheckIcon, run: go('/settings/audit') });
