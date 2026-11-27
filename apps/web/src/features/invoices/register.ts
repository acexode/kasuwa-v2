import { registerCommand } from '@/shell/registry/commands';
import { registerNavItem } from '@/shell/registry/nav';

registerNavItem({ id: 'invoices', labelKey: 'invoices.nav', icon: 'file-spreadsheet', href: (t) => `/${t}/invoices`, section: 'main', order: 44 });

registerCommand({ id: 'invoices.open', label: 'Open invoices', keywords: ['billing', 'ageing', 'receivables'], scope: 'global', group: 'Navigate', run: ({ tenant, push, close }) => { close(); if (tenant) push(`/${tenant}/invoices`); } });
