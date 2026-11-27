import { describe, expect, it } from 'vitest';
import type { NavGroup, NavItem } from '@/shell/registry/nav';
import { buildRail, hubContaining, hubFor } from './hubs';

const item = (id: string, over: Partial<NavItem> = {}): NavItem => ({ id, label: id, href: (t) => `/${t}/${id}`, section: 'main', order: 1, ...over });
const group = (id: string, items: NavItem[], label?: string): NavGroup => ({ section: { id, order: 0, label }, items });

describe('buildRail', () => {
  const groups = [
    group('main', [item('home'), item('inbox'), item('my-work'), item('quotes'), item('calls'), item('workflows'), item('dashboards'), item('settings'), item('marketplace')]),
    group('objects', [item('object.person'), item('object.task'), item('object.custom_thing')]),
    group('settings', [item('settings.channels', { href: (t) => `/${t}/settings/channels`, section: 'settings' })]),
    group('favourites', [item('nav.fav', { section: 'favourites' })]),
    group('nav-section.abc', [item('nav.a', { section: 'nav-section.abc' })], 'Field ops'),
  ];
  const rail = buildRail(groups, 'acme');

  it('pins Today, Conversations and My work in order', () => {
    expect(rail.pinned.map((i) => i.id)).toEqual(['home', 'inbox', 'my-work']);
  });

  it('places existing items into hubs by id and sends unknown objects to Records', () => {
    const by = Object.fromEntries(rail.hubs.map((h) => [h.id, h.items.map((i) => i.id)]));
    expect(by.sales).toEqual(expect.arrayContaining(['quotes', 'object.person']));
    expect(by['contact-centre']).toEqual(['calls']);
    expect(by.automation).toEqual(['workflows']);
    expect(by.insights).toEqual(['dashboards']);
    expect(by.records).toEqual(expect.arrayContaining(['object.task', 'object.custom_thing']));
  });

  it('keeps settings and marketplace at the bottom and hides individual settings pages', () => {
    expect(rail.bottom.map((i) => i.id)).toEqual(['marketplace', 'settings']);
    expect(rail.hubs.flatMap((h) => h.items).some((i) => i.id === 'settings.channels')).toBe(false);
  });

  it('puts favourites first and keeps admin-curated sections as their own hubs after the standard ones', () => {
    expect(rail.favourites.map((i) => i.id)).toEqual(['nav.fav']);
    expect(rail.hubs[rail.hubs.length - 1]).toMatchObject({ id: 'nav-section.abc', label: 'Field ops' });
  });

  it('lets an item opt into a hub explicitly', () => {
    expect(hubFor(item('whatever', { hub: 'service' }))).toBe('service');
  });

  it('finds the hub that owns the current page', () => {
    expect(hubContaining(rail, (i) => i.id === 'calls')).toBe('contact-centre');
    expect(hubContaining(rail, (i) => i.id === 'nav.fav')).toBe('favourites');
    expect(hubContaining(rail, () => false)).toBeNull();
  });
});
