import { registerCommand } from '@/shell/registry/commands';
import { isLowBandwidth, setLowBandwidth } from './low-bandwidth';
import { syncNow } from './offline-api';

registerCommand({ id: 'offline.sync', label: 'Sync offline changes now', keywords: ['offline', 'queue', 'sync'], scope: 'global', group: 'Offline', run: ({ close }) => { close(); void syncNow(); } });
registerCommand({
  id: 'offline.low-bandwidth', label: 'Toggle low-bandwidth mode', keywords: ['data', 'saver', 'slow', 'images'], scope: 'global', group: 'Offline',
  run: ({ close }) => { close(); setLowBandwidth(!isLowBandwidth()); },
});
