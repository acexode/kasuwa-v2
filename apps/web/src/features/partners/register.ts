import { Handshake } from 'lucide-react';
import { getTenant } from '@/lib/api';
import { registerCommand } from '@/shell/registry/commands';
import { registerNavItem } from '@/shell/registry/nav';

registerNavItem({ id: 'settings.partners', label: 'Partner programme', labelKey: 'partners.admin.nav', icon: 'handshake', href: (t) => `/${t}/settings/partners`, section: 'settings', order: 141 });
registerCommand({ id: 'settings.partners', label: 'Settings: Partner programme', group: 'Settings', scope: 'global', icon: Handshake, keywords: ['deal registration', 'mdf', 'lead distribution'], run: ({ close, push }) => { close(); push(`/${getTenant()}/settings/partners`); } });
