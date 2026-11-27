import { registerCommand } from '@/shell/registry/commands';
import { registerNavItem } from '@/shell/registry/nav';
import { registerCustomWidget } from '@/features/layouts/widget-registry';
import { ButtonsWidget } from '@/features/buttons/buttons-bar';
import { CheckinWidget } from '@/features/checkin/checkin-widget';
import { DocumentsWidget } from './documents-widget';

// Record-page widgets are CUSTOM widgets resolved by `config.component`: add a CUSTOM widget in the layout editor
// with component `documents`, `checkin` or `custom-buttons`.
registerCustomWidget('documents', DocumentsWidget);
registerCustomWidget('checkin', CheckinWidget);
registerCustomWidget('custom-buttons', ButtonsWidget);

registerNavItem({ id: 'settings.sandboxes', labelKey: 'sandboxes.nav', icon: 'settings', href: (t) => `/${t}/settings/sandboxes`, section: 'settings', order: 190 });

registerCommand({ id: 'sandboxes.open', label: 'Open sandboxes and configuration deploy', keywords: ['sandbox', 'deploy', 'export', 'configuration'], scope: 'global', group: 'Settings', run: ({ push, close }) => { close(); push('settings/sandboxes'); } });
