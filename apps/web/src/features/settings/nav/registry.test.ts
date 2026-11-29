import { describe, expect, it } from 'vitest';
import type { NavItem } from '@/shell/registry/nav';
import './pages';
import { collectSettingsPages, getSettingsPages, groupSettingsPages, type SettingsPage } from './registry';

const page = (id: string, group: SettingsPage['group'], order = 1, flag?: string): SettingsPage => ({ id, group, order, flag, label: id, href: (t) => `/${t}/settings/${id}` });
const nav = (id: string, section: string, path: string): NavItem => ({ id, section, label: id, href: (t) => `/${t}${path}` });

describe('settings registry', () => {
  it('groups, orders and drops empty groups', () => {
    const g = groupSettingsPages([page('b', 'workspace', 2), page('a', 'workspace', 1), page('me', 'you')], null);
    expect(g.map((x) => x.group)).toEqual(['you', 'workspace']);
    expect(g[1]!.pages.map((p) => p.id)).toEqual(['a', 'b']);
  });

  it('hides flagged pages without the flag, shows all while flags are unknown', () => {
    const all = [page('open', 'workspace'), page('sec', 'workspace', 2, 'SECURITY')];
    expect(groupSettingsPages(all, new Set())[0]!.pages.map((p) => p.id)).toEqual(['open']);
    expect(groupSettingsPages(all, new Set(['SECURITY']))[0]!.pages).toHaveLength(2);
    expect(groupSettingsPages(all, null)[0]!.pages).toHaveLength(2);
  });

  it('bridges legacy settings nav items once, by href', () => {
    const out = collectSettingsPages(
      [page('members', 'workspace')],
      [nav('x', 'settings', '/settings/members'), nav('y', 'settings', '/settings/newthing'), nav('home', 'main', '/'), nav('settings', 'workspace', '/settings'), nav('o', 'objects', '/objects/person')],
      't',
    );
    expect(out.map((p) => p.id)).toEqual(['members', 'nav.y']);
  });

  it('keeps a labelled Call scripts shortcut in Channels that opens /scripts', () => {
    const p = getSettingsPages('acme').find((x) => x.id === 'scripts');
    expect(p?.group).toBe('channels');
    expect(p?.labelKey).toBe('settingsNav.pages.scripts');
    expect(p?.href('acme')).toBe('/acme/scripts');
  });
});
