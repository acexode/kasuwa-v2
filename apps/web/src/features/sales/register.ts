import { Shuffle } from 'lucide-react';
import { AutomationIcon, LeadsIcon, PipelineIcon, type IconComponent } from '@kasuwa/ui';
import { registerCustomWidget } from '@/features/layouts/widget-registry';
import { registerCommand } from '@/shell/registry/commands';
import { registerNavItem } from '@/shell/registry/nav';
import { LeadConvertWidget } from './lead-convert';
import { GuidedSellingWidget, HierarchyWidget, OrgChartWidget, SummaryWidget } from './widgets';

registerNavItem({ id: 'sales.board', labelKey: 'sales.nav.board', icon: PipelineIcon, href: (t) => `/${t}/pipelines`, section: 'main', order: 12 });
registerNavItem({ id: 'settings.pipelines', labelKey: 'sales.nav.pipelines', icon: AutomationIcon, href: (t) => `/${t}/settings/pipelines`, section: 'settings', order: 150 });
registerNavItem({ id: 'settings.lead-assignment', labelKey: 'sales.nav.assignment', icon: Shuffle, href: (t) => `/${t}/settings/lead-assignment`, section: 'settings', order: 151 });

// Record-page widgets. In the layout editor add a CUSTOM widget and set `component` to one of these names.
registerCustomWidget('sales.summary', SummaryWidget); // account or contact: 360 summary
registerCustomWidget('sales.hierarchy', HierarchyWidget); // account: parent/child tree with rollups
registerCustomWidget('sales.org-chart', OrgChartWidget); // account or opportunity: contacts, roles, influence
registerCustomWidget('sales.guided-selling', GuidedSellingWidget); // opportunity: stage checklist and tips
registerCustomWidget('sales.lead-convert', LeadConvertWidget); // lead: convert wizard

const go = (id: string, label: string, path: string, icon: IconComponent, keywords: string[] = []) =>
  registerCommand({
    id, label, group: 'Navigate', scope: 'global', icon, keywords,
    run: ({ tenant, push, close }) => { close(); if (tenant) push(`/${tenant}/${path}`); },
  });

go('sales.board', 'Go to pipeline board', 'pipelines', PipelineIcon, ['deals', 'kanban', 'opportunities']);
go('sales.pipelines', 'Settings: pipelines', 'settings/pipelines', AutomationIcon, ['stages', 'rotting']);
go('sales.assignment', 'Settings: lead assignment rules', 'settings/lead-assignment', Shuffle, ['round robin', 'routing']);
go('sales.leads', 'Go to leads', 'objects/lead', LeadsIcon, ['new lead', 'prospects']);
