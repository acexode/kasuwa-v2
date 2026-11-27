import { getCommands, registerCommand, registerSearchProvider, getActiveScopes } from './commands';
import { groupNav, registerNavItem, registerNavSection, setNavSource, getNavState } from './nav';
import { closeSidePanel, getSidePanelStack, openSidePanel, registerSidePanelPage, sidePanelBack } from './side-panels';
import { eventToCombo, listShortcuts, registerShortcut } from '../shortcuts';

describe('command registry', () => {
  it('registers and unregisters commands', () => {
    const off = registerCommand({ id: 't.one', label: 'One', scope: 'global', run: () => undefined });
    expect(getCommands().some((c) => c.id === 't.one')).toBe(true);
    off();
    expect(getCommands().some((c) => c.id === 't.one')).toBe(false);
  });

  it('a stale unregister does not remove a newer command with the same id', () => {
    const off1 = registerCommand({ id: 't.dup', label: 'A', scope: 'global', run: () => undefined });
    registerCommand({ id: 't.dup', label: 'B', scope: 'global', run: () => undefined });
    off1();
    expect(getCommands().find((c) => c.id === 't.dup')?.label).toBe('B');
  });

  it('global scope is always active', () => {
    expect(getActiveScopes().has('global')).toBe(true);
  });

  it('search providers register', () => {
    const off = registerSearchProvider({ id: 'p', label: 'P', search: async () => [] });
    off();
  });
});

describe('nav registry', () => {
  it('groups by section, sorts by order, and replaces items per source', () => {
    registerNavSection({ id: 'tsec', label: 'T', order: 99 });
    registerNavItem({ id: 'b', label: 'B', href: (t) => `/${t}/b`, section: 'tsec', order: 2 });
    registerNavItem({ id: 'a', label: 'A', href: (t) => `/${t}/a`, section: 'tsec', order: 1 });
    setNavSource('dyn', [{ id: 'c', label: 'C', href: (t) => `/${t}/c`, section: 'tsec', order: 0 }]);
    let g = groupNav(getNavState()).find((x) => x.section.id === 'tsec')!;
    expect(g.items.map((i) => i.id)).toEqual(['c', 'a', 'b']);
    setNavSource('dyn', []);
    g = groupNav(getNavState()).find((x) => x.section.id === 'tsec')!;
    expect(g.items.map((i) => i.id)).toEqual(['a', 'b']);
    expect(g.items[0]!.href('acme')).toBe('/acme/a');
  });

  it('hides empty sections', () => {
    registerNavSection({ id: 'empty-sec', label: 'E', order: 1000 });
    expect(groupNav(getNavState()).some((g) => g.section.id === 'empty-sec')).toBe(false);
  });
});

describe('side panel stack', () => {
  it('pushes, goes back, and closes', () => {
    registerSidePanelPage({ id: 'sp.a', title: 'A', load: async () => ({ default: () => null }) });
    closeSidePanel();
    openSidePanel('sp.a', { n: 1 });
    openSidePanel('sp.a', { n: 2 });
    expect(getSidePanelStack()).toHaveLength(2);
    sidePanelBack();
    expect(getSidePanelStack().map((e) => e.props)).toEqual([{ n: 1 }]);
    closeSidePanel();
    expect(getSidePanelStack()).toHaveLength(0);
  });
});

describe('shortcuts', () => {
  it('normalises key events', () => {
    const base = { metaKey: false, ctrlKey: false, altKey: false, shiftKey: false };
    expect(eventToCombo({ ...base, key: 'k', ctrlKey: true })).toBe('mod+k');
    expect(eventToCombo({ ...base, key: 'K', metaKey: true, shiftKey: true })).toBe('mod+shift+k');
    expect(eventToCombo({ ...base, key: '?', shiftKey: true })).toBe('?');
    expect(eventToCombo({ ...base, key: 'ArrowDown' })).toBe('down');
  });

  it('lists registered shortcuts and commands with shortcuts', () => {
    const off = registerShortcut('x', () => undefined, { description: 'Test X', scope: 'record' });
    const offC = registerCommand({ id: 't.sc', label: 'Cmd SC', scope: 'global', shortcut: 'g t', run: () => undefined });
    const all = listShortcuts();
    expect(all).toContainEqual({ combo: 'x', description: 'Test X', scope: 'record' });
    expect(all).toContainEqual({ combo: 'g t', description: 'Cmd SC', scope: 'global' });
    off();
    offC();
  });
});
