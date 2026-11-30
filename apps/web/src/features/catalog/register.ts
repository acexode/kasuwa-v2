import { createElement } from 'react';
import { registerCustomWidget } from '@/features/layouts/widget-registry';
import { registerCommand } from '@/shell/registry/commands';
import { registerNavItem } from '@/shell/registry/nav';
import { registerSidePanelPage } from '@/shell/registry/side-panels';
import { OpportunityLineItems } from './opportunity-line-items';

registerNavItem({ id: 'catalog', labelKey: 'catalog.nav', icon: 'catalogue', href: (t) => `/${t}/catalog`, section: 'main', order: 42 });

registerCommand({ id: 'catalog.open', label: 'Open product catalogue', keywords: ['products', 'price book', 'discounts'], scope: 'global', group: 'Navigate', run: ({ tenant, push, close }) => { close(); if (tenant) push(`/${tenant}/catalog`); } });

registerSidePanelPage<{ id: string }>({
  id: 'commerce.opportunity-lines',
  title: () => 'Line items',
  load: () => import('./line-items-panel'),
});

// Add a CUSTOM widget with config { component: 'commerce.line-items' } to the opportunity layout to show the editor on the record page.
registerCustomWidget('commerce.line-items', ({ recordId }) => createElement(OpportunityLineItems, { opportunityId: recordId }));
