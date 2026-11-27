import { MessagesSquare } from 'lucide-react';
import { getTenant } from '@/lib/api';
import { registerCommand } from '@/shell/registry/commands';
import { registerNavItem } from '@/shell/registry/nav';

registerNavItem({ id: 'settings.community', label: 'Community moderation', labelKey: 'community.admin.nav', icon: 'users', href: (t) => `/${t}/settings/community`, section: 'settings', order: 142 });
registerCommand({ id: 'settings.community', label: 'Settings: Community moderation', group: 'Settings', scope: 'global', icon: MessagesSquare, keywords: ['forum', 'moderation queue'], run: ({ close, push }) => { close(); push(`/${getTenant()}/settings/community`); } });
