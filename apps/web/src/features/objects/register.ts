import { registerSidePanelPage } from '@/shell/registry/side-panels';
import type { RecordPanelProps } from './record-panel';

// Generic record preview. S2 replaces the component; keep the page id 'record' and the props shape stable.
registerSidePanelPage<RecordPanelProps>({
  id: 'record',
  title: (p) => p.object,
  load: () => import('./record-panel'),
  fullPage: (p, tenant) => `/${tenant}/objects/${p.object}/${p.id}`,
});
