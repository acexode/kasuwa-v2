import { registerCommand } from '@/shell/registry/commands';
import { registerNavItem } from '@/shell/registry/nav';

registerNavItem({ id: 'qa', labelKey: 'qa.nav.root', icon: 'qa-inspect', href: (t) => `/${t}/qa`, section: 'main', order: 46 });
registerCommand({ id: 'qa.scorecards', label: 'QA scorecards', keywords: ['quality', 'evaluation'], scope: 'global', group: 'Navigate', run: ({ push, tenant, close }) => { if (tenant) push(`/${tenant}/qa/scorecards`); close(); } });
