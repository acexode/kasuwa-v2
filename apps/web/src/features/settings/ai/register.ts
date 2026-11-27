import { registerCommand } from '@/shell/registry/commands';
import { registerNavItem } from '@/shell/registry/nav';
import { ScrollText } from 'lucide-react';
import { BarChartIcon, ChatbotsIcon } from '@kasuwa/ui';

registerNavItem({ id: 'settings.ai', label: 'AI settings', icon: ChatbotsIcon, href: (t) => `/${t}/settings/ai`, section: 'workspace', order: 60 });
registerNavItem({ id: 'settings.usage', label: 'Usage and credits', icon: BarChartIcon, href: (t) => `/${t}/settings/usage`, section: 'workspace', order: 61 });
registerNavItem({ id: 'settings.audit', label: 'Audit log', icon: ScrollText, href: (t) => `/${t}/settings/audit`, section: 'workspace', order: 62 });

for (const [id, label, path, icon] of [
  ['settings.ai', 'Go to AI settings', 'settings/ai', ChatbotsIcon],
  ['settings.usage', 'Go to usage and credits', 'settings/usage', BarChartIcon],
  ['settings.audit', 'Go to audit log', 'settings/audit', ScrollText],
] as const) {
  registerCommand({ id: `go.${id}`, label, group: 'Navigate', scope: 'global', icon, run: ({ tenant, push, close }) => (close(), push(`/${tenant}/${path}`)) });
}
