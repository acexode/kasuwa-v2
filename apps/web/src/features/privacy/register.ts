import { FileSearch } from 'lucide-react';
import { getTenant } from '@/lib/api';
import { registerCommand } from '@/shell/registry/commands';
import { registerNavItem } from '@/shell/registry/nav';

registerNavItem({ id: 'settings.privacy', label: 'Data requests', labelKey: 'privacy.nav', icon: 'file', href: (t) => `/${t}/settings/privacy`, section: 'settings', order: 161 });
registerCommand({
  id: 'settings.privacy', label: 'Settings: Data subject requests (DSAR)', keywords: ['dsar', 'erasure', 'access request', 'privacy'], group: 'Settings', scope: 'global', icon: FileSearch,
  run: ({ push, close }) => { close(); push(`/${getTenant()}/settings/privacy`); },
});
