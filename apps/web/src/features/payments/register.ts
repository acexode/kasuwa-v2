import { registerCommand } from '@/shell/registry/commands';
import { registerNavItem } from '@/shell/registry/nav';

registerNavItem({ id: 'payments', labelKey: 'payments.nav', icon: 'payments', href: (t) => `/${t}/payments`, section: 'main', order: 45 });

registerCommand({ id: 'payments.open', label: 'Open payments', keywords: ['paystack', 'flutterwave', 'receipts'], scope: 'global', group: 'Navigate', run: ({ tenant, push, close }) => { close(); if (tenant) push(`/${tenant}/payments`); } });
