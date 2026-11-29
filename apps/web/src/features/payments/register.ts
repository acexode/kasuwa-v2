import { registerCommand } from '@/shell/registry/commands';
import { registerNavItem } from '@/shell/registry/nav';
import { registerSettingsPage } from '@/features/settings/nav/registry';

registerNavItem({ id: 'payments', labelKey: 'payments.nav', icon: 'payments', href: (t) => `/${t}/payments`, section: 'main', order: 45 });

registerCommand({ id: 'payments.open', label: 'Open payments', keywords: ['paystack', 'flutterwave', 'receipts'], scope: 'global', group: 'Navigate', run: ({ tenant, push, close }) => { close(); if (tenant) push(`/${tenant}/payments`); } });

registerSettingsPage({ group: 'integrations', id: 'payments', labelKey: 'payments.settings.title', icon: 'payments', flag: 'COMMERCE_ADMIN', href: (t) => `/${t}/settings/payments`, order: 35 });
