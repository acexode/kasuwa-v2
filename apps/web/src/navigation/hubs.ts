import type { NavGroup, NavItem } from '@/shell/registry/nav';
import { isHiddenFromRecords } from './records';
import { BOTTOM_IDS, HUB_ITEMS, HUB_ORDER, PINNED_IDS, RAIL_LABEL_KEYS, SETTINGS_PAGES_IN_RAIL, type HubId } from './sitemap';

/**
 * RAIL MODEL: turns the flat nav registry into the rail's shape (ai-sitemap): three pinned places, favourites, hubs, and a
 * bottom group. Features keep registering flat items; `sitemap.ts` says where each one sits and `records.ts` says which
 * objects the Records group hides, so no route has to move. An item with no place in the sitemap does not appear.
 */
export type { HubId };
export const HUBS = HUB_ORDER;

export type RailHub = { id: string; label?: string; labelKey?: string; items: NavItem[] };
export type RailModel = { pinned: NavItem[]; favourites: NavItem[]; hubs: RailHub[]; bottom: NavItem[] };

type ListedHub = Exclude<HubId, 'records'>;

const order = (a: NavItem, b: NavItem) => (a.order ?? 100) - (b.order ?? 100);

const hubOfId = (id: string): ListedHub | undefined => (Object.keys(HUB_ITEMS) as ListedHub[]).find((h) => HUB_ITEMS[h].includes(id));

export function hubFor(item: NavItem): HubId {
  return hubOfId(item.id) ?? (item.hub as HubId | undefined) ?? 'records';
}

/** The sitemap names some items differently from the page title; the rail uses the sitemap's name. */
const named = (item: NavItem): NavItem => (RAIL_LABEL_KEYS[item.id] ? { ...item, labelKey: RAIL_LABEL_KEYS[item.id] } : item);

/**
 * `hideSettingsPages` drops the individual settings pages (they live in the settings drawer; the rail keeps one entry),
 * except the two the sitemap puts in hubs. Sections created by the navigation API (admin-curated menus) are kept as their
 * own hubs, after the standard ones, and an object an admin placed there leaves the Records group.
 */
export function buildRail(groups: NavGroup[], tenant: string, opts: { hideSettingsPages?: boolean } = {}): RailModel {
  const hide = opts.hideSettingsPages ?? true;
  const all = groups.flatMap((g) => g.items.map((item) => ({ item, section: g.section.id })));
  const visible = all.filter(({ item }) => !(hide && !SETTINGS_PAGES_IN_RAIL.has(item.id) && /\/settings\/[^/]/.test(item.href(tenant))));
  const pinned: NavItem[] = [];
  const favourites: NavItem[] = [];
  const bottom: NavItem[] = [];
  const standard = new Map<HubId, NavItem[]>();
  const custom = new Map<string, { label?: string; labelKey?: string; items: NavItem[] }>();
  const sectionMeta = new Map(groups.map((g) => [g.section.id, g.section]));
  const placedByAdmin = new Set(visible.filter(({ section }) => section.startsWith('nav-section.')).map(({ item }) => item.href(tenant)));
  const put = (hub: HubId, item: NavItem) => standard.set(hub, [...(standard.get(hub) ?? []), item]);

  for (const { item: raw, section } of visible) {
    const item = named(raw);
    const listed = hubOfId(item.id);
    if (PINNED_IDS.includes(item.id)) pinned.push(item);
    else if (BOTTOM_IDS.includes(item.id)) bottom.push(item);
    else if (section === 'favourites') favourites.push(item);
    else if (section.startsWith('nav-section.')) {
      const meta = sectionMeta.get(section);
      const cur = custom.get(section) ?? { label: meta?.label, labelKey: meta?.labelKey, items: [] };
      cur.items.push(item);
      custom.set(section, cur);
    } else if (listed) put(listed, item);
    else if (item.hub && item.hub in HUB_ITEMS) put(item.hub as HubId, item);
    else if (item.id.startsWith('object.') && !isHiddenFromRecords(item.id.slice('object.'.length)) && !placedByAdmin.has(item.href(tenant))) put('records', item);
  }
  pinned.sort((a, b) => PINNED_IDS.indexOf(a.id) - PINNED_IDS.indexOf(b.id));
  bottom.sort((a, b) => BOTTOM_IDS.indexOf(a.id) - BOTTOM_IDS.indexOf(b.id));
  // Listed items keep the sitemap's order; an item that opted into a hub by itself comes after them, by `order`.
  const rank = (hub: HubId, i: NavItem) => {
    const k = hub === 'records' ? -1 : HUB_ITEMS[hub].indexOf(i.id);
    return k < 0 ? Number.MAX_SAFE_INTEGER : k;
  };
  const hubs: RailHub[] = [
    ...HUB_ORDER.filter((h) => standard.has(h.id)).map((h) => ({
      id: h.id,
      labelKey: h.labelKey,
      items: standard.get(h.id)!.sort((a, b) => rank(h.id, a) - rank(h.id, b) || order(a, b)),
    })),
    ...[...custom].map(([id, h]) => ({ id, label: h.label, labelKey: h.labelKey, items: h.items.sort(order) })),
  ];
  return { pinned, favourites: favourites.sort(order), hubs, bottom };
}

/** The hub that owns the current page, so a collapsed hub can show "you are here". */
export function hubContaining(model: RailModel, isCurrent: (i: NavItem) => boolean): string | null {
  if (model.favourites.some(isCurrent)) return 'favourites';
  return model.hubs.find((h) => h.items.some(isCurrent))?.id ?? null;
}
