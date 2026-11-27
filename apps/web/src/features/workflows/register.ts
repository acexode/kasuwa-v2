import { Code2, GitBranch, Inbox, Webhook, Workflow } from 'lucide-react';
import { registerCommand } from '@/shell/registry/commands';
import { registerNavItem } from '@/shell/registry/nav';

registerNavItem({ id: 'workflows', labelKey: 'workflows.nav.workflows', icon: Workflow, href: (t) => `/${t}/workflows`, section: 'workspace', order: 40 });
registerNavItem({ id: 'approvals', labelKey: 'workflows.nav.approvals', icon: Inbox, href: (t) => `/${t}/approvals`, section: 'workspace', order: 41 });

const go = (id: string, label: string, path: string, icon: typeof Workflow, shortcut?: string) =>
  registerCommand({
    id, label, group: 'Navigate', scope: 'global', icon, shortcut, keywords: ['automation'],
    run: ({ tenant, push, close }) => { close(); if (tenant) push(`/${tenant}/${path}`); },
  });

go('workflows.open', 'Go to workflows', 'workflows', Workflow, 'g w');
go('approvals.inbox', 'Go to my approvals', 'approvals', Inbox);
go('blueprint.settings', 'Settings: stage gating (Blueprint)', 'settings/blueprint', GitBranch);
go('developers.webhooks', 'Settings: webhooks', 'settings/developers/webhooks', Webhook);
go('developers.functions', 'Settings: logic functions', 'settings/developers/functions', Code2);
