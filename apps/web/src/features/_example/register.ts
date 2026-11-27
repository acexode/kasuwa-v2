import { FlaskConical } from 'lucide-react';
import { registerCommand } from '@/shell/registry/commands';
import { openSidePanel, registerSidePanelPage } from '@/shell/registry/side-panels';
import { notify } from '@/shell/notify';

/**
 * Worked example of every extension point. Copy this folder when starting a feature.
 * Dev-only: nothing here is registered in production builds.
 */
if (process.env.NODE_ENV !== 'production') {
  registerSidePanelPage<{ message: string }>({
    id: 'example.hello',
    title: 'Example panel',
    load: () => import('./hello-panel'),
  });

  registerCommand({
    id: 'example.panel',
    label: 'Example: open side panel',
    group: 'Developer',
    scope: 'global',
    icon: FlaskConical,
    keywords: ['demo', 'sample'],
    run: ({ close }) => {
      close();
      openSidePanel('example.hello', { message: 'Hello from a registered side-panel page' });
    },
  });

  registerCommand({
    id: 'example.nested',
    label: 'Example: nested command page',
    group: 'Developer',
    scope: 'global',
    icon: FlaskConical,
    shortcut: 'g e',
    run: () => ({
      id: 'example.nested.page',
      title: 'Pick one',
      commands: [
        { id: 'example.toast', label: 'Show a toast', scope: 'global', run: ({ close }) => (close(), void notify.success('It works')) },
        { id: 'example.open', label: 'Open panel', scope: 'global', run: ({ close }) => (close(), openSidePanel('example.hello', { message: 'From nested page' })) },
      ],
    }),
  });
}
