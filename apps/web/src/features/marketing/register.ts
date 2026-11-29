import { BroadcastsIcon } from '@kasuwa/ui';
import { getTenant } from '@/lib/api';
import { registerCommand } from '@/shell/registry/commands';
import { registerCustomWidget } from '@/features/layouts/widget-registry';
import { registerNavItem } from '@/shell/registry/nav';
import { registerSettingsPage } from '@/features/settings/nav/registry';
import { MarketingSummaryWidget } from './summary-widget';

registerNavItem({ id: 'marketing', labelKey: 'marketing.nav', icon: 'broadcasts', href: (t) => `/${t}/marketing`, section: 'main', order: 45 });

const go = (path: string) => ({ push, close }: { push: (h: string) => void; close: () => void }) => {
  close();
  push(`/${getTenant()}${path}`);
};

const COMMANDS: [string, string, string, string[]][] = [
  ['segments', 'Marketing: Segments', '/marketing/segments', ['audience', 'list', 'filter']],
  ['journeys', 'Marketing: Journeys', '/marketing/journeys', ['nurture', 'flow', 'automation']],
  ['sequences', 'Marketing: Sequences', '/marketing/sequences', ['cadence', 'outreach', 'sales engagement']],
  ['sequence-tasks', 'Marketing: My sequence tasks', '/marketing/sequences/tasks', ['call', 'task', 'cadence']],
  ['scoring', 'Marketing: Lead scoring', '/marketing/scoring', ['grade', 'points']],
  ['forms', 'Marketing: Forms', '/marketing/forms', ['embed', 'capture']],
  ['pages', 'Marketing: Landing pages', '/marketing/pages', ['landing', 'page builder']],
  ['broadcasts', 'Marketing: WhatsApp and SMS broadcasts', '/marketing/broadcasts', ['whatsapp', 'sms', 'opt-out']],
  ['ab-tests', 'Marketing: A/B tests', '/marketing/ab-tests', ['split', 'subject line']],
  ['events', 'Marketing: Events', '/marketing/events', ['webinar', 'registration', 'attendance']],
  ['attribution', 'Marketing: Attribution report', '/marketing/attribution', ['influence', 'utm', 'campaign']],
];
for (const [id, label, path, keywords] of COMMANDS) registerCommand({ id: `marketing.${id}`, label, keywords, group: 'Marketing', scope: 'global', icon: BroadcastsIcon, run: go(path) });

// Usable in any record layout as a CUSTOM widget with config { component: 'marketing-summary' }.
registerCustomWidget('marketing-summary', MarketingSummaryWidget);

registerSettingsPage({ group: 'integrations', id: 'marketing', labelKey: 'mktD.settings.nav', icon: 'broadcasts', flag: 'MARKETING_MANAGE', href: (t) => `/${t}/settings/marketing`, order: 37 });
