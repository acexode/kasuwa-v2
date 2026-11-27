import { registerCommand } from '@/shell/registry/commands';
import { registerNavItem } from '@/shell/registry/nav';
import { Bot, ChartNoAxesColumn, ScrollText } from 'lucide-react';

registerNavItem({ id: 'settings.ai', label: 'AI settings', icon: Bot, href: (t) => `/${t}/settings/ai`, section: 'workspace', order: 60 });
registerNavItem({ id: 'settings.usage', label: 'Usage and credits', icon: ChartNoAxesColumn, href: (t) => `/${t}/settings/usage`, section: 'workspace', order: 61 });
registerNavItem({ id: 'settings.audit', label: 'Audit log', icon: ScrollText, href: (t) => `/${t}/settings/audit`, section: 'workspace', order: 62 });

for (const [id, label, path, icon] of [
  ['settings.ai', 'Go to AI settings', 'settings/ai', Bot],
  ['settings.usage', 'Go to usage and credits', 'settings/usage', ChartNoAxesColumn],
  ['settings.audit', 'Go to audit log', 'settings/audit', ScrollText],
] as const) {
  registerCommand({ id: `go.${id}`, label, group: 'Navigate', scope: 'global', icon, run: ({ tenant, push, close }) => (close(), push(`/${tenant}/${path}`)) });
}
