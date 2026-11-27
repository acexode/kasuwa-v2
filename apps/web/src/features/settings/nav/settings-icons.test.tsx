import { getIcon, ICON_MAP } from '@kasuwa/ui';
import '@/features';
import { registerShellNav } from '@/shell/app-shell';
import { getNavState, groupNav, setNavSource } from '@/shell/registry/nav';
import { buildRail } from '@/navigation/hubs';
import { objectNavItems } from '@/navigation/records';
import { SEEDED_OBJECTS } from '@/navigation/seeded-objects.fixture';
import { inkOf, similarPairs } from '@/test/ink';
import { registerAdminPage } from '../workspace-pages';
import { SETTINGS_GROUP_ICONS } from './group-icons';
import { getSettingsPages } from './registry';

registerAdminPage();
const pages = getSettingsPages('acme');
const MAX_OVERLAP = 0.65;
const resolve = (icon: unknown) => (typeof icon === 'function' ? (icon as ReturnType<typeof getIcon>) : getIcon(icon as string | undefined));

describe('settings icons', () => {
  it('registers the settings pages', () => {
    expect(pages.length).toBeGreaterThan(40);
  });

  it('gives every settings page a named icon, not the fallback', () => {
    for (const p of pages) {
      expect(typeof p.icon, `${p.id} has an icon name`).toBe('string');
      expect(ICON_MAP[p.icon as string], `${p.id}: ${String(p.icon)} is in the icon map`).toBeDefined();
      expect(resolve(p.icon), p.id).not.toBe(ICON_MAP.file);
    }
  });

  it('gives no two settings pages the same icon, by name or by how it looks', async () => {
    const names = pages.map((p) => p.icon as string);
    expect(names.filter((n, i) => names.indexOf(n) !== i)).toEqual([]);
    const marks = await Promise.all(pages.map(async (p) => ({ id: p.id, ink: await inkOf(resolve(p.icon)) })));
    expect(similarPairs(marks, MAX_OVERLAP)).toEqual([]);
  });

  it('resolves the nine group icons, each different from the others and from every rail icon', async () => {
    const groups = Object.entries(SETTINGS_GROUP_ICONS);
    expect(groups).toHaveLength(9);
    for (const [id, name] of groups) expect(ICON_MAP[name], id).toBeDefined();
    registerShellNav();
    setNavSource('metadata', objectNavItems(SEEDED_OBJECTS));
    const rail = buildRail(groupNav(getNavState()), 'acme');
    const railItems = [...rail.pinned, ...rail.hubs.flatMap((h) => h.items), ...rail.bottom];
    const marks = [
      ...(await Promise.all(groups.map(async ([id, name]) => ({ id: `group:${id}`, ink: await inkOf(getIcon(name)) })))),
      ...(await Promise.all(railItems.map(async (i) => ({ id: `rail:${i.id}`, ink: await inkOf(resolve(i.icon)) })))),
    ];
    // Only pairs that involve a group icon matter here; rail-vs-rail is covered by the rail test.
    expect(similarPairs(marks, MAX_OVERLAP).filter((p) => p.includes('group:'))).toEqual([]);
  });
});
