import { registerCommand } from '@/shell/registry/commands';
import { registerNavItem } from '@/shell/registry/nav';

registerNavItem({ id: 'gamification', labelKey: 'gamification.nav', icon: 'podium', href: (t) => `/${t}/revenue/gamification`, section: 'main', order: 37 });
registerCommand({ id: 'gamification.open', label: 'Go to leaderboard', keywords: ['badges', 'contest', 'target'], group: 'Navigate', scope: 'global', run: ({ push, tenant, close }) => (close(), push(`/${tenant}/revenue/gamification`)) });
registerCommand({ id: 'gamification.tv', label: 'Open team TV view', keywords: ['wallboard', 'display'], group: 'Navigate', scope: 'global', run: ({ push, tenant, close }) => (close(), push(`/tv/${tenant}/leaderboard`)) });
registerCommand({ id: 'gamification.sales', label: 'Sales leaderboard, targets and badges', keywords: ['contest', 'target', 'badge', 'won'], group: 'Navigate', scope: 'global', run: ({ push, tenant, close }) => (close(), push(`/${tenant}/revenue/gamification?view=sales`)) });
