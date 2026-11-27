import { LayoutDashboard, LayoutList } from 'lucide-react';
import { DashboardsIcon, DownloadIcon, ReportsIcon, UploadIcon } from '@kasuwa/ui';
import { api } from '@/lib/api';
import type { ListResponse, ObjectMetadata } from '@/lib/contracts';
import { registerCommand, type Command, type CommandContext } from '@/shell/registry/commands';
import { registerNavItem } from '@/shell/registry/nav';

/** Nested command page that lists the workspace's objects and runs `go(object)` for the chosen one. */
const pickObject = (id: string, title: string, go: (o: ObjectMetadata, ctx: CommandContext) => void) => (ctx: CommandContext) => ({
  id,
  title,
  placeholder: title,
  commands: async (): Promise<Command[]> => {
    const objs = await api.get<ListResponse<ObjectMetadata>>('/metadata/objects');
    return objs.data
      .filter((o) => o.isActive)
      .map((o) => ({ id: `${id}.${o.apiName}`, label: o.labelPlural, scope: 'global' as const, run: () => (ctx.close(), go(o, ctx)) }));
  },
});

registerCommand({
  id: 'views.import', label: 'Import records…', group: 'Data', scope: 'global', icon: UploadIcon, keywords: ['csv', 'xlsx', 'upload'],
  run: (ctx) => pickObject('views.import.pick', 'Import into…', (o, c) => c.push(`/${c.tenant}/objects/${o.apiName}/import`))(ctx),
});
registerCommand({
  id: 'views.export', label: 'Export records…', group: 'Data', scope: 'global', icon: DownloadIcon, keywords: ['csv', 'xlsx', 'download'],
  run: (ctx) => pickObject('views.export.pick', 'Export from…', (o, c) => c.push(`/${c.tenant}/objects/${o.apiName}?export=1`))(ctx),
});
registerCommand({
  id: 'views.create', label: 'Create view…', group: 'Create', scope: 'global', icon: LayoutList, keywords: ['kanban', 'calendar', 'table'],
  run: (ctx) => pickObject('views.create.pick', 'Create a view of…', (o, c) => c.push(`/${c.tenant}/objects/${o.apiName}?newView=1`))(ctx),
});
registerCommand({
  id: 'dashboards.open', label: 'Go to dashboards', group: 'Navigate', scope: 'global', icon: LayoutDashboard, shortcut: 'g d',
  run: ({ push, tenant, close }) => (close(), push(`/${tenant}/dashboards`)),
});
registerCommand({
  id: 'reports.open', label: 'Go to reports', group: 'Navigate', scope: 'global', icon: ReportsIcon,
  run: ({ push, tenant, close }) => (close(), push(`/${tenant}/reports`)),
});

registerNavItem({ id: 'dashboards', label: 'Dashboards', labelKey: 'dashboards.navLabel', icon: DashboardsIcon, href: (t) => `/${t}/dashboards`, section: 'main', order: 30 });
registerNavItem({ id: 'reports', label: 'Reports', labelKey: 'reports.navLabel', icon: ReportsIcon, href: (t) => `/${t}/reports`, section: 'main', order: 31 });
