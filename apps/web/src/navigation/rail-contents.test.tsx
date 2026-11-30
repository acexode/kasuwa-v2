import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { render } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { HelpIcon, ICON_MAP, getIcon } from '@kasuwa/ui';
import '@/features';
import { registerShellNav } from '@/shell/app-shell';
import { getNavState, groupNav, registerNavSection, setNavSource, type NavItem } from '@/shell/registry/nav';
import { buildRail } from './hubs';
import { HIDDEN_FROM_RECORDS, objectNavItems } from './records';
import { SEEDED_OBJECTS } from './seeded-objects.fixture';

registerShellNav();
registerNavSection({ id: 'nav-section.ops', label: 'Field ops', order: 40 });
setNavSource('metadata', objectNavItems(SEEDED_OBJECTS));
const TENANT = 'acme';
const rail = buildRail(groupNav(getNavState()), TENANT);
const hubItems = (id: string) => rail.hubs.find((h) => h.id === id)?.items.map((i) => i.id);
const everyItem = [...rail.pinned, ...rail.hubs.flatMap((h) => h.items), ...rail.bottom];

// The sitemap (ai-sitemap page 000), written out again here on purpose: the rail must match this, not itself.
const SITEMAP_HUBS: [string, string[]][] = [
  ['sales', ['object.lead', 'sales.board', 'object.company', 'object.person', 'quotes', 'invoices', 'payments', 'catalog', 'forecast', 'territories']],
  ['service', ['service', 'knowledge', 'surveys']],
  ['marketing', ['marketing.segments', 'marketing.journeys', 'marketing.broadcasts', 'marketing.sequences', 'marketing.forms', 'marketing.events', 'marketing.ab-tests', 'marketing.attribution']],
  ['contact-centre', ['calls', 'campaigns', 'settings.scripts', 'qa', 'wallboards', 'gamification']],
  ['insights', ['dashboards', 'reports']],
  ['automation', ['workflows', 'approvals', 'settings.blueprint', 'chatbots', 'ai']],
];

const drawing = (Icon: ReturnType<typeof getIcon>) => {
  const { container, unmount } = render(<Icon />);
  const svg = container.querySelector('svg')!;
  const out = [...svg.children].map((c) => c.outerHTML).join('');
  unmount();
  return out;
};
const iconOf = (item: NavItem) => (typeof item.icon === 'function' ? item.icon : getIcon(item.icon));

describe('rail contents follow the sitemap', () => {
  it('pins Today, Conversations and My work, and ends with Marketplace and Settings', () => {
    expect(rail.pinned.map((i) => i.id)).toEqual(['home', 'inbox', 'my-work']);
    expect(rail.bottom.map((i) => i.id)).toEqual(['marketplace', 'settings']);
  });

  it('lists the hubs in the sitemap order, each with its items in the sitemap order', () => {
    expect(rail.hubs.map((h) => h.id)).toEqual([...SITEMAP_HUBS.map(([id]) => id), 'records']);
    for (const [id, items] of SITEMAP_HUBS) expect(hubItems(id), id).toEqual(items);
  });

  it('shows each thing once: no id, no route, and no hub entry repeated', () => {
    const hrefs = everyItem.map((i) => i.href(TENANT));
    expect(new Set(hrefs).size).toBe(hrefs.length);
    const ids = everyItem.map((i) => i.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('keeps hidden objects out of the Records group, whatever the seed marks as built in', () => {
    const records = hubItems('records') ?? [];
    for (const apiName of Object.keys(HIDDEN_FROM_RECORDS)) expect(records, apiName).not.toContain(`object.${apiName}`);
    // Outside the hubs the sitemap gives them, no hidden object turns up anywhere else either.
    const objectIds = everyItem.filter((i) => i.id.startsWith('object.')).map((i) => i.id);
    expect(objectIds.filter((id) => !records.includes(id)).sort()).toEqual(['object.company', 'object.lead', 'object.person']);
  });

  it('lists the user-facing seeded objects in Records, in the seed order', () => {
    expect(hubItems('records')).toEqual([
      'object.checkIn', 'object.competitor', 'object.dealRegistration', 'object.esignEnvelope', 'object.household',
      'object.mdfRequest', 'object.partner', 'object.purchaseOrder', 'object.salesOrder', 'object.subscription',
    ].sort((a, b) => SEEDED_OBJECTS.findIndex((o) => `object.${o.apiName}` === a) - SEEDED_OBJECTS.findIndex((o) => `object.${o.apiName}` === b)));
  });

  it('always shows a custom object, unless an admin put it in a hub', () => {
    const custom = objectNavItems([{ apiName: 'fleetVehicle', labelPlural: 'Vehicles', icon: 'truck' }, { apiName: 'depot', labelPlural: 'Depots', icon: 'map' }]);
    setNavSource('metadata', [...objectNavItems(SEEDED_OBJECTS), ...custom]);
    setNavSource('navigation-api', [{ id: 'nav.depot', label: 'Depots', href: (t) => `/${t}/objects/depot`, section: 'nav-section.ops', order: 1 }]);
    const withCustom = buildRail(groupNav(getNavState()), TENANT);
    const records = withCustom.hubs.find((h) => h.id === 'records')!.items.map((i) => i.id);
    expect(records).toContain('object.fleetVehicle');
    expect(records).not.toContain('object.depot');
    setNavSource('navigation-api', []);
    setNavSource('metadata', objectNavItems(SEEDED_OBJECTS));
  });

  it('gives every hidden object a reason', () => {
    for (const [apiName, why] of Object.entries(HIDDEN_FROM_RECORDS)) expect(why.length, apiName).toBeGreaterThan(3);
  });
});

describe('rail icons', () => {
  const all = [...everyItem.map((i) => ({ id: i.id, item: i })), { id: 'help', item: { id: 'help', icon: HelpIcon } as NavItem }];

  it.each(all.map((a) => [a.id, a.item] as const))('%s has a named icon, not the fallback', (_id, item) => {
    if (typeof item.icon === 'string') expect(ICON_MAP[item.icon], `${item.icon} is in the icon map`).toBeDefined();
    else expect(item.icon, 'has an icon').toBeDefined();
    expect(iconOf(item)).not.toBe(ICON_MAP.file);
  });

  it('gives every rail item its own drawing', () => {
    const seen = new Map<string, string>();
    for (const { id, item } of all) {
      const d = drawing(iconOf(item));
      expect(seen.get(d), `${id} shares its drawing with ${seen.get(d)}`).toBeUndefined();
      seen.set(d, id);
    }
  });
});

describe('rail labels', () => {
  // Resolved from this file, not the working directory, so the test passes however vitest is started.
  const dir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'messages');
  const catalogue = (locale: string) =>
    Object.fromEntries(readdirSync(join(dir, locale)).filter((f) => f.endsWith('.json')).map((f) => [f.slice(0, -5), JSON.parse(readFileSync(join(dir, locale, f), 'utf8'))]));
  const lookup = (cat: Record<string, unknown>, key: string) => key.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], cat);

  it.each(['en', 'fr', 'pcm'])('every rail label resolves in %s', (locale) => {
    const cat = catalogue(locale);
    const en = catalogue('en');
    for (const item of everyItem) {
      if (!item.labelKey) { expect(item.label, item.id).toBeTruthy(); continue; }
      expect(lookup(cat, item.labelKey) ?? lookup(en, item.labelKey), `${item.id}: ${item.labelKey}`).toBeTypeOf('string');
    }
  });
});

describe('rail icons look different at small sizes', () => {
  // Distinct path data is not enough: two bar charts or two suns differ in code but not to the eye. Rasterise each icon
  // and compare the ink: a high overlap (intersection over union) means a person would take them for the same icon.
  const SIZE = 32;
  const ink = async (Icon: ReturnType<typeof getIcon>) => {
    const sharp = (await import('sharp')).default;
    const svg = renderToStaticMarkup(<Icon size={SIZE} />).replace(/currentColor/g, '#000').replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ');
    const { data } = await sharp(Buffer.from(svg), { density: 72 }).flatten({ background: '#fff' }).greyscale().raw().toBuffer({ resolveWithObject: true });
    return Uint8Array.from(data, (v) => (v < 160 ? 1 : 0));
  };
  const overlap = (a: Uint8Array, b: Uint8Array) => {
    let both = 0, either = 0;
    for (let i = 0; i < a.length; i++) { const x = a[i] ?? 0, y = b[i] ?? 0; both += x & y; either += x | y; }
    return both / either;
  };

  it('no two rail icons are near-identical', async () => {
    const items = [...everyItem, { id: 'help', icon: HelpIcon } as NavItem];
    const marks = await Promise.all(items.map((i) => ink(iconOf(i))));
    const worst: string[] = [];
    let max = 0;
    for (let a = 0; a < items.length; a++) {
      for (let b = a + 1; b < items.length; b++) {
        const o = overlap(marks[a]!, marks[b]!);
        max = Math.max(max, o);
        if (o > MAX_OVERLAP) worst.push(`${items[a]!.id} ~ ${items[b]!.id}: ${o.toFixed(2)}`);
      }
    }
    if (process.env.RAIL_OVERLAP_LOG) console.log('max overlap', max.toFixed(3));
    expect(worst).toEqual([]);
  });
});

const MAX_OVERLAP = 0.65;
