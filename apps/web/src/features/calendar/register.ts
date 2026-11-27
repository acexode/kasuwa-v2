import { CalendarDays } from 'lucide-react';
import { getTenant } from '@/lib/api';
import { registerCommand } from '@/shell/registry/commands';
import { registerNavItem } from '@/shell/registry/nav';
import { openSidePanel, registerSidePanelPage } from '@/shell/registry/side-panels';

registerSidePanelPage<Record<string, unknown>>({ id: 'calendar.event', title: () => 'New event', load: () => import('./event-panel') });
registerNavItem({ id: 'calendar', labelKey: 'calendar.nav', icon: 'calendar', href: (t) => `/${t}/calendar`, section: 'main', order: 30 });
registerCommand({ id: 'calendar.create', label: 'Create event', keywords: ['meeting', 'schedule'], group: 'Create', scope: 'global', icon: CalendarDays, run: ({ close }) => { close(); openSidePanel('calendar.event', {}); } });
registerCommand({ id: 'settings.booking', label: 'Settings: Booking pages', group: 'Settings', scope: 'global', icon: CalendarDays, run: ({ close, push }) => { close(); push(`/${getTenant()}/settings/booking-pages`); } });
