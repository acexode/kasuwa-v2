import { EmailIcon } from '@kasuwa/ui';
import { registerCommand } from '@/shell/registry/commands';
import { openSidePanel, registerSidePanelPage } from '@/shell/registry/side-panels';

registerSidePanelPage<Record<string, unknown>>({
  id: 'email.composer',
  title: () => 'Compose email',
  load: () => import('./composer-panel'),
});

registerCommand({
  id: 'email.compose',
  label: 'Compose email',
  keywords: ['send', 'mail', 'write'],
  group: 'Create',
  scope: 'global',
  icon: EmailIcon,
  shortcut: 'mod+shift+e',
  run: ({ close }) => {
    close();
    openSidePanel('email.composer', {});
  },
});
