import { registerCommand } from '@/shell/registry/commands';
import { registerNavItem } from '@/shell/registry/nav';

registerNavItem({ id: 'inbox', labelKey: 'inbox.nav', icon: 'conversations', href: (t) => `/${t}/inbox`, section: 'main', order: 20, mobile: true });
registerCommand({ id: 'inbox.open', label: 'Go to inbox', keywords: ['messages', 'conversations', 'whatsapp', 'chat'], scope: 'global', group: 'Go to', run: ({ tenant, push, close }) => { close(); if (tenant) push(`/${tenant}/inbox`); } });
