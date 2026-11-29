import { registerCommand } from '@/shell/registry/commands';
import { registerNavItem } from '@/shell/registry/nav';
import { registerSettingsPage } from '@/features/settings/nav/registry';

registerNavItem({ id: 'invoices', labelKey: 'invoices.nav', icon: 'invoices', href: (t) => `/${t}/invoices`, section: 'main', order: 44 });

registerCommand({ id: 'invoices.open', label: 'Open invoices', keywords: ['billing', 'ageing', 'receivables'], scope: 'global', group: 'Navigate', run: ({ tenant, push, close }) => { close(); if (tenant) push(`/${tenant}/invoices`); } });

registerSettingsPage({ group: 'integrations', id: 'invoices', labelKey: 'invoiceSettings.nav', icon: 'invoices', flag: 'COMMERCE_ADMIN', href: (t) => `/${t}/settings/invoices`, order: 36 });
