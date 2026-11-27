import type { NavGroup, NavItem } from '@/shell/registry/nav';

/**
 * RAIL MODEL: turns the flat nav registry into the rail's shape (app-shell family): three pinned places, favourites,
 * hubs, and a bottom group. Existing features keep registering flat items; this file decides where each one sits,
 * so no route has to move. An item can opt in with `hub`, otherwise it is placed by id below.
 */
export type HubId = 'sales' | 'contact-centre' | 'marketing' | 'service' | 'automation' | 'insights' | 'records';

export const HUBS: { id: HubId; labelKey: string }[] = [
  { id: 'sales', labelKey: 'shell.hubs.sales' },
  { id: 'contact-centre', labelKey: 'shell.hubs.contactCentre' },
  { id: 'marketing', labelKey: 'shell.hubs.marketing' },
  { id: 'service', labelKey: 'shell.hubs.service' },
  { id: 'automation', labelKey: 'shell.hubs.automation' },
  { id: 'insights', labelKey: 'shell.hubs.insights' },
  { id: 'records', labelKey: 'shell.hubs.records' },
];

const PINNED = ['home', 'inbox', 'my-work'];
const BOTTOM = ['marketplace', 'settings'];

const HUB_OF: Record<string, HubId> = {
  'sales.board': 'sales', 'object.opportunity': 'sales', 'object.company': 'sales', 'object.person': 'sales',
  quotes: 'sales', invoices: 'sales', payments: 'sales', catalog: 'sales', forecast: 'sales', territories: 'sales',
  calls: 'contact-centre', qa: 'contact-centre', wallboards: 'contact-centre', gamification: 'contact-centre',
  marketing: 'marketing', campaigns: 'marketing',
  service: 'service', knowledge: 'service', surveys: 'service',
  workflows: 'automation', approvals: 'automation', chatbots: 'automation', ai: 'automation',
  dashboards: 'insights', reports: 'insights', insights: 'insights',
};

export type RailHub = { id: string; label?: string; labelKey?: string; items: NavItem[] };
export type RailModel = { pinned: NavItem[]; favourites: NavItem[]; hubs: RailHub[]; bottom: NavItem[] };

const order = (a: NavItem, b: NavItem) => (a.order ?? 100) - (b.order ?? 100);

export function hubFor(item: NavItem): HubId {
  return (item.hub as HubId | undefined) ?? HUB_OF[item.id] ?? 'records';
}

/**
 * `hideSettingsPages` drops the individual settings pages (they live in the settings drawer; the rail keeps one entry).
 * Sections created by the navigation API (admin-curated menus) are kept as their own hubs, after the standard ones.
 */
export function buildRail(groups: NavGroup[], tenant: string, opts: { hideSettingsPages?: boolean } = {}): RailModel {
  const hide = opts.hideSettingsPages ?? true;
  const all = groups.flatMap((g) => g.items.map((item) => ({ item, section: g.section.id })));
  const visible = all.filter(({ item }) => !(hide && /\/settings\/[^/]/.test(item.href(tenant))));
  const pinned: NavItem[] = [];
  const favourites: NavItem[] = [];
  const bottom: NavItem[] = [];
  const standard = new Map<HubId, NavItem[]>();
  const custom = new Map<string, { label?: string; labelKey?: string; items: NavItem[] }>();
  const sectionMeta = new Map(groups.map((g) => [g.section.id, g.section]));

  for (const { item, section } of visible) {
    if (PINNED.includes(item.id)) pinned.push(item);
    else if (BOTTOM.includes(item.id)) bottom.push(item);
    else if (section === 'favourites') favourites.push(item);
    else if (section.startsWith('nav-section.')) {
      const meta = sectionMeta.get(section);
      const cur = custom.get(section) ?? { label: meta?.label, labelKey: meta?.labelKey, items: [] };
      cur.items.push(item);
      custom.set(section, cur);
    } else {
      const hub = hubFor(item);
      standard.set(hub, [...(standard.get(hub) ?? []), item]);
    }
  }
  pinned.sort((a, b) => PINNED.indexOf(a.id) - PINNED.indexOf(b.id));
  bottom.sort((a, b) => BOTTOM.indexOf(a.id) - BOTTOM.indexOf(b.id));
  const hubs: RailHub[] = [
    ...HUBS.filter((h) => standard.has(h.id)).map((h) => ({ id: h.id, labelKey: h.labelKey, items: standard.get(h.id)!.sort(order) })),
    ...[...custom].map(([id, h]) => ({ id, label: h.label, labelKey: h.labelKey, items: h.items.sort(order) })),
  ];
  return { pinned, favourites: favourites.sort(order), hubs, bottom };
}

/** The hub that owns the current page, so a collapsed hub can show "you are here". */
export function hubContaining(model: RailModel, isCurrent: (i: NavItem) => boolean): string | null {
  if (model.favourites.some(isCurrent)) return 'favourites';
  return model.hubs.find((h) => h.items.some(isCurrent))?.id ?? null;
}
