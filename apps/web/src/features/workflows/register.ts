import { Webhook } from 'lucide-react';
import { ApiIcon, ApprovalsIcon, AutomationIcon, WorkflowsIcon } from '@kasuwa/ui';
import { registerCommand } from '@/shell/registry/commands';
import { registerNavItem } from '@/shell/registry/nav';

registerNavItem({ id: 'workflows', labelKey: 'workflows.nav.workflows', icon: WorkflowsIcon, href: (t) => `/${t}/workflows`, section: 'workspace', order: 40 });
registerNavItem({ id: 'approvals', labelKey: 'workflows.nav.approvals', icon: ApprovalsIcon, href: (t) => `/${t}/approvals`, section: 'workspace', order: 41 });

const go = (id: string, label: string, path: string, icon: typeof WorkflowsIcon, shortcut?: string) =>
  registerCommand({
    id, label, group: 'Navigate', scope: 'global', icon, shortcut, keywords: ['automation'],
    run: ({ tenant, push, close }) => { close(); if (tenant) push(`/${tenant}/${path}`); },
  });

go('workflows.open', 'Go to workflows', 'workflows', WorkflowsIcon, 'g w');
go('approvals.inbox', 'Go to my approvals', 'approvals', ApprovalsIcon);
go('blueprint.settings', 'Settings: stage gating (Blueprint)', 'settings/blueprint', AutomationIcon);
go('developers.webhooks', 'Settings: webhooks', 'settings/developers/webhooks', Webhook);
go('developers.functions', 'Settings: logic functions', 'settings/developers/functions', ApiIcon);
