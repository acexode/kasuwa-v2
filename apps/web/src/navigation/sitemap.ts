/**
 * THE SITEMAP, as data: what the rail shows and in what order (ai-sitemap pages 000 and 001).
 * Features keep registering their own nav items under their own ids; this file only says where each one sits.
 * Hubs link to the routes that exist today, so no URL moves.
 */
export type HubId = 'sales' | 'service' | 'marketing' | 'contact-centre' | 'insights' | 'automation' | 'records';

export const HUB_ORDER: { id: HubId; labelKey: string }[] = [
  { id: 'sales', labelKey: 'shell.hubs.sales' },
  { id: 'service', labelKey: 'shell.hubs.service' },
  { id: 'marketing', labelKey: 'shell.hubs.marketing' },
  { id: 'contact-centre', labelKey: 'shell.hubs.contactCentre' },
  { id: 'insights', labelKey: 'shell.hubs.insights' },
  { id: 'automation', labelKey: 'shell.hubs.automation' },
  { id: 'records', labelKey: 'shell.hubs.records' },
];

export const PINNED_IDS = ['home', 'inbox', 'my-work'];
export const BOTTOM_IDS = ['marketplace', 'settings'];

/** Each hub's items, in the sitemap's order. An id is a nav item id from the registry. */
export const HUB_ITEMS: Record<Exclude<HubId, 'records'>, string[]> = {
  sales: ['object.lead', 'sales.board', 'object.company', 'object.person', 'quotes', 'invoices', 'payments', 'catalog', 'forecast', 'territories'],
  service: ['service', 'knowledge', 'surveys'],
  marketing: ['marketing.segments', 'marketing.journeys', 'marketing.broadcasts', 'marketing.sequences', 'marketing.forms', 'marketing.events', 'marketing.ab-tests', 'marketing.attribution'],
  'contact-centre': ['calls', 'campaigns', 'settings.scripts', 'qa', 'wallboards', 'gamification'],
  insights: ['dashboards', 'reports'],
  automation: ['workflows', 'approvals', 'settings.blueprint', 'chatbots', 'ai'],
};

/**
 * Where the sitemap names an item differently from the page's own title. Keys are nav item ids, values are `shell.rail.*`
 * i18n keys, so the rail reads like the sitemap without touching the feature's own labels.
 */
export const RAIL_LABEL_KEYS: Record<string, string> = {
  inbox: 'shell.rail.conversations',
  'sales.board': 'shell.rail.opportunities',
  campaigns: 'shell.rail.queues',
  qa: 'shell.rail.qa',
  ai: 'shell.rail.aiAssistant',
  'settings.scripts': 'shell.rail.scripts',
  'settings.blueprint': 'shell.rail.blueprints',
  'marketing.segments': 'shell.rail.segments',
  'marketing.journeys': 'shell.rail.journeys',
  'marketing.broadcasts': 'shell.rail.broadcasts',
  'marketing.sequences': 'shell.rail.sequences',
  'marketing.forms': 'shell.rail.formsPages',
  'marketing.events': 'shell.rail.events',
  'marketing.ab-tests': 'shell.rail.experiments',
  'marketing.attribution': 'shell.rail.attribution',
};

/** Hub items that live under /settings but still belong in the rail, so the settings-page filter must let them through. */
export const SETTINGS_PAGES_IN_RAIL = new Set(['settings.scripts', 'settings.blueprint']);
