import { registerSidePanelPage } from '@/shell/registry/side-panels';
import type { CreateRecordPanelProps } from './create-panel';

/** "customerOrder" -> "Customer order": the panel's own heading carries the translated object label. */
const humanize = (api: string) => {
  const s = api.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
};

// Create-with-form side panel. Page id is stable API: other features open it with { object, defaults? }.
registerSidePanelPage<CreateRecordPanelProps>({
  id: 'actions.create',
  title: (p) => humanize(p.object),
  load: () => import('./create-panel'),
});
