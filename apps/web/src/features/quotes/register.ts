import { registerCommand } from '@/shell/registry/commands';
import { registerNavItem } from '@/shell/registry/nav';

registerNavItem({ id: 'quotes', labelKey: 'quotes.nav', icon: 'file-text', href: (t) => `/${t}/quotes`, section: 'main', order: 43 });

registerCommand({ id: 'quotes.open', label: 'Open quotes', keywords: ['proposal', 'quote'], scope: 'global', group: 'Navigate', run: ({ tenant, push, close }) => { close(); if (tenant) push(`/${tenant}/quotes`); } });
