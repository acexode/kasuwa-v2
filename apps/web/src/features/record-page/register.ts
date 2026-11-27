import { registerSidePanelPage } from '@/shell/registry/side-panels';
import type { QuickCreateProps, RecordPreviewProps } from './record-panels';

// Record preview from a list (open without leaving it) and quick create. Page ids are stable API for other streams.
registerSidePanelPage<RecordPreviewProps>({
  id: 'record.preview',
  title: (p) => p.object,
  load: async () => ({ default: (await import('./record-panels')).RecordPreviewPanel }),
  fullPage: (p, tenant) => `/${tenant}/objects/${p.object}/${p.id}`,
});

registerSidePanelPage<QuickCreateProps>({
  id: 'record.create',
  title: (p) => p.object,
  load: async () => ({ default: (await import('./record-panels')).QuickCreatePanel }),
});
