import { AtSign } from 'lucide-react';
import { WebchatIcon } from '@kasuwa/ui';
import { getTenant } from '@/lib/api';
import { registerCommand } from '@/shell/registry/commands';

const go = (path: string) => ({ push, close }: { push: (h: string) => void; close: () => void }) => {
  close();
  push(`/${getTenant()}${path}`);
};

registerCommand({ id: 'settings.accounts', label: 'Settings: Email accounts', keywords: ['gmail', 'outlook', 'imap', 'connect'], group: 'Settings', scope: 'global', icon: AtSign, run: go('/settings/accounts') });
registerCommand({ id: 'settings.sending-domains', label: 'Settings: Sending domains', keywords: ['dkim', 'dns', 'spf'], group: 'Settings', scope: 'global', icon: WebchatIcon, run: go('/settings/sending-domains') });
