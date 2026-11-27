import { MessageSquare } from 'lucide-react';
import { getTenant } from '@/lib/api';
import { registerCommand } from '@/shell/registry/commands';
import { registerNavItem } from '@/shell/registry/nav';

registerNavItem({ id: 'settings.chat', label: 'Chat integrations', labelKey: 'chatops.admin.nav', icon: 'message', href: (t) => `/${t}/settings/chat`, section: 'settings', order: 143 });
registerCommand({ id: 'settings.chat', label: 'Settings: Chat integrations', group: 'Settings', scope: 'global', icon: MessageSquare, keywords: ['slack', 'teams'], run: ({ close, push }) => { close(); push(`/${getTenant()}/settings/chat`); } });
