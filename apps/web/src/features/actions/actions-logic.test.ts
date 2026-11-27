import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { availableActions, titleValue, type ActionInputs } from './action-model';
import { buildCatalog, parseRoute, type CatalogInput } from './command-catalog';
import { flagFor } from './command-flags';
import { buildOptionsItems } from './options-menu';
import { pushRecent } from './recent';
import { rowIndexFromTarget } from './row-context-menu';

const inputs = (over: Partial<ActionInputs> = {}): ActionInputs => ({ count: 1, hasOwnerField: true, has: () => true, can: () => true, ...over });

describe('availableActions', () => {
  it('offers nothing without a selection', () => {
    expect(availableActions(inputs({ count: 0 }))).toEqual([]);
  });

  it('offers the full set for one record', () => {
    expect(availableActions(inputs())).toEqual(['update', 'assignOwner', 'favourite', 'runWorkflow', 'export', 'delete']);
  });

  it('offers merge only for 2 to 10 explicit records', () => {
    expect(availableActions(inputs({ count: 2 }))).toContain('merge');
    expect(availableActions(inputs({ count: 11 }))).not.toContain('merge');
    expect(availableActions(inputs({ count: 5, allMatching: true }))).not.toContain('merge');
    expect(availableActions(inputs({ count: 5, allMatching: true }))).not.toContain('favourite');
  });

  it('hides actions the user has no permission for', () => {
    const readOnly = availableActions(inputs({ can: () => false, has: (f) => f === 'EXPORT_CSV' }));
    expect(readOnly).toEqual(['favourite', 'export']);
    expect(availableActions(inputs({ has: () => false }))).not.toContain('export');
    expect(availableActions(inputs({ has: () => false }))).not.toContain('runWorkflow');
  });

  it('skips assign-owner for objects without an owner field', () => {
    expect(availableActions(inputs({ hasOwnerField: false }))).not.toContain('assignOwner');
  });

  it('offers restore and destroy in the trash, gated by permission', () => {
    expect(availableActions(inputs({ trash: true }))).toEqual(['restore', 'destroy']);
    expect(availableActions(inputs({ trash: true, can: (a) => a !== 'destroy' }))).toEqual(['restore']);
  });
});

describe('titleValue', () => {
  it('splits a full name and trims text', () => {
    expect(titleValue('FULL_NAME', '  Ada Lovelace King ')).toEqual({ firstName: 'Ada', lastName: 'Lovelace King' });
    expect(titleValue('FULL_NAME', 'Cher')).toEqual({ firstName: 'Cher', lastName: '' });
    expect(titleValue('TEXT', '  Acme ')).toBe('Acme');
  });
});

describe('options menu items', () => {
  const t = (k: string, v?: Record<string, unknown>) => (v ? `${k}:${JSON.stringify(v)}` : k);
  const on = { import: vi.fn(), export: vi.fn(), trash: vi.fn(), fields: vi.fn(), group: vi.fn(), compact: vi.fn(), copy: vi.fn(), favourite: vi.fn() };
  const base = { t, can: { import: true, export: true }, type: 'TABLE' as const, trash: false, selected: 0, compact: false, groupBy: undefined, groupable: [{ value: 'stage', label: 'Stage' }], isFavourite: false, on };
  const labels = (items: ReturnType<typeof buildOptionsItems>) => items.map((i) => ('label' in i ? i.label : i.type));

  it('lists import, export, trash and view options for a table', () => {
    expect(labels(buildOptionsItems(base))).toEqual(['import', 'exportView', 'separator', 'seeDeleted', 'separator', 'viewOptions', 'editFields', 'groupBy', 'compactOff', 'separator', 'copyLink', 'addViewFavourite']);
  });

  it('exports the selection when rows are selected and hides what the user cannot do', () => {
    const items = buildOptionsItems({ ...base, selected: 3, can: { import: false, export: true } });
    expect(labels(items)).not.toContain('import');
    expect(labels(items)).toContain('exportSelection:{"count":3}');
    expect(labels(buildOptionsItems({ ...base, can: { import: false, export: false } }))).toEqual(['separator', 'seeDeleted', 'separator', 'viewOptions', 'editFields', 'groupBy', 'compactOff', 'separator', 'copyLink', 'addViewFavourite']);
  });

  it('reduces to the trash toggle while viewing deleted records', () => {
    expect(labels(buildOptionsItems({ ...base, trash: true }))).toEqual(['import', 'exportView', 'separator', 'hideDeleted']);
  });

  it('only offers fields and compact mode on tables, grouping on tables and lists', () => {
    expect(labels(buildOptionsItems({ ...base, type: 'KANBAN' }))).not.toContain('editFields');
    expect(labels(buildOptionsItems({ ...base, type: 'LIST' }))).toContain('groupBy');
    expect(labels(buildOptionsItems({ ...base, type: 'LIST' }))).not.toContain('compactOff');
  });

  it('wires group-by choices and favourite state', () => {
    const items = buildOptionsItems({ ...base, groupBy: 'stage', isFavourite: true });
    const group = items.find((i) => 'label' in i && i.label === 'groupBy') as { children: { label: string; onSelect: () => void }[] };
    expect(group.children.map((c) => c.label)).toEqual(['noGrouping', 'Stage ✓']);
    group.children[0]!.onSelect();
    expect(on.group).toHaveBeenCalledWith(null);
    expect(labels(items)).toContain('removeViewFavourite');
  });
});

describe('command catalog', () => {
  const obj = (apiName: string, over: Record<string, unknown> = {}) => ({ id: `id-${apiName}`, apiName, labelSingular: apiName.toUpperCase(), labelPlural: `${apiName}s`, isSystem: false, isCustom: false, isActive: true, labelIdentifierField: 'name', ...over });
  const input = (over: Partial<CatalogInput> = {}): CatalogInput => ({
    t: (k, v) => (v ? `${k}:${Object.values(v).join('/')}` : k),
    has: () => true,
    can: () => true,
    objects: [obj('person'), obj('company'), obj('taskTarget', { labelIdentifierField: null }), obj('legacy', { isActive: false })],
    dashboards: [{ id: 'd1', name: 'Sales' }],
    views: [{ id: 'v1', name: 'Open deals', object: 'deal' }],
    settingsPages: [
      { id: 'profile', label: 'Profile', href: 'settings/profile' },
      { id: 'roles', label: 'Roles', href: 'settings/roles', flag: 'ROLES' },
      { id: 'future', label: 'Future page', href: 'settings/future', flag: 'WORKSPACE' },
      { id: 'secret', label: 'Hidden', href: 'settings/secret', hidden: true },
    ],
    recent: [{ object: 'person', id: 'p1', label: 'Ada', objectLabel: 'PERSON' }],
    route: {},
    trashView: false,
    theme: 'light',
    setTheme: vi.fn(),
    ...over,
  });
  const ids = (cmds: ReturnType<typeof buildCatalog>) => cmds.map((c) => c.id);

  it('creates one "Create" command per creatable object and skips junction and inactive objects', () => {
    const cmds = buildCatalog(input());
    expect(ids(cmds).filter((i) => i.startsWith('actions.create.'))).toEqual(['actions.create.person', 'actions.create.company']);
  });

  it('hides create commands without create permission', () => {
    const cmds = buildCatalog(input({ can: (o, a) => !(o === 'company' && a === 'create') }));
    expect(ids(cmds)).toContain('actions.create.person');
    expect(ids(cmds)).not.toContain('actions.create.company');
  });

  it('adds navigation to dashboards, views, recent records and settings', () => {
    const cmds = ids(buildCatalog(input()));
    expect(cmds).toEqual(expect.arrayContaining(['actions.nav.dashboard.d1', 'actions.nav.view.v1', 'actions.recent.person.p1', 'actions.settings.profile', 'actions.theme.toggle']));
  });

  it('filters settings and workflow commands by permission flags', () => {
    const cmds = ids(buildCatalog(input({ has: () => false })));
    expect(cmds).toContain('actions.settings.profile');
    expect(cmds).not.toContain('actions.settings.roles');
    expect(cmds).not.toContain('actions.runWorkflow');
  });

  it('builds a settings command for every registered page, applying flags and hidden', () => {
    const all = ids(buildCatalog(input())).filter((i) => i.startsWith('actions.settings.'));
    expect(all).toEqual(['actions.settings.profile', 'actions.settings.roles', 'actions.settings.future']);
    expect(ids(buildCatalog(input({ has: (f) => f === 'WORKSPACE' }))).filter((i) => i.startsWith('actions.settings.'))).toEqual(['actions.settings.profile', 'actions.settings.future']);
    const cmd = buildCatalog(input()).find((c) => c.id === 'actions.settings.future')!;
    const ctx = { tenant: 'acme', push: vi.fn(), close: vi.fn(), openSidePanel: vi.fn(), openPage: vi.fn() };
    void cmd.run(ctx);
    expect(ctx.push).toHaveBeenCalledWith('/acme/settings/future');
  });

  it('adds import, export and see-deleted when an object index is open', () => {
    const cmds = ids(buildCatalog(input({ route: { object: 'person' } })));
    expect(cmds).toEqual(expect.arrayContaining(['actions.ctx.import', 'actions.ctx.export', 'actions.ctx.seeDeleted']));
    expect(ids(buildCatalog(input({ route: { object: 'person' }, trashView: true })))).toContain('actions.ctx.hideDeleted');
    expect(ids(buildCatalog(input({ route: { object: 'person' }, has: (f) => f !== 'IMPORT_CSV' })))).not.toContain('actions.ctx.import');
    expect(ids(buildCatalog(input({ route: { object: 'person', id: 'x' } })))).not.toContain('actions.ctx.import');
  });

  it('navigates with the tenant prefix and closes the menu', () => {
    const cmd = buildCatalog(input()).find((c) => c.id === 'actions.nav.dashboard.d1')!;
    const ctx = { tenant: 'acme', push: vi.fn(), close: vi.fn(), openSidePanel: vi.fn(), openPage: vi.fn() };
    void cmd.run(ctx);
    expect(ctx.close).toHaveBeenCalled();
    expect(ctx.push).toHaveBeenCalledWith('/acme/dashboards/d1');
  });

  it('opens the create form in the side panel', () => {
    const cmd = buildCatalog(input()).find((c) => c.id === 'actions.create.person')!;
    const ctx = { tenant: 'acme', push: vi.fn(), close: vi.fn(), openSidePanel: vi.fn(), openPage: vi.fn() };
    void cmd.run(ctx);
    expect(ctx.close).toHaveBeenCalled();
  });

  it('toggles the theme', () => {
    const setTheme = vi.fn();
    const run = (theme: string) => {
      setTheme.mockClear();
      void buildCatalog(input({ theme, setTheme })).find((c) => c.id === 'actions.theme.toggle')!.run({ tenant: 'a', push: vi.fn(), close: vi.fn(), openSidePanel: vi.fn(), openPage: vi.fn() });
      return setTheme.mock.calls[0]![0];
    };
    expect(run('light')).toBe('dark');
    expect(run('dark')).toBe('light');
  });
});

describe('helpers', () => {
  it('parses object and record from the path', () => {
    expect(parseRoute('/acme/objects/person')).toEqual({ object: 'person', id: undefined });
    expect(parseRoute('/acme/objects/person/0190a5b2-3c4d-7e8f-9a0b-1c2d3e4f5a6b')).toEqual({ object: 'person', id: '0190a5b2-3c4d-7e8f-9a0b-1c2d3e4f5a6b' });
    expect(parseRoute('/acme/dashboards')).toEqual({});
  });

  it('keeps the recent list unique, newest first and capped', () => {
    let list = pushRecent([], { object: 'a', id: '1', label: 'one' });
    list = pushRecent(list, { object: 'a', id: '2', label: 'two' });
    list = pushRecent(list, { object: 'a', id: '1', label: 'one again' });
    expect(list.map((r) => r.id)).toEqual(['1', '2']);
    for (let i = 0; i < 20; i++) list = pushRecent(list, { object: 'b', id: String(i), label: 'x' });
    expect(list).toHaveLength(8);
  });

  it('maps legacy commands to the flag they need', () => {
    expect(flagFor({ id: 'settings.audit' })).toBe('AUDIT_LOGS');
    expect(flagFor({ id: 'views.export' })).toBe('EXPORT_CSV');
    expect(flagFor({ id: 'whatever', requires: 'ROLES' })).toBe('ROLES');
    expect(flagFor({ id: 'dashboards.open' })).toBeUndefined();
  });

  it('reads the data row index from a grid row', () => {
    const row = document.createElement('div');
    row.setAttribute('role', 'row');
    row.setAttribute('aria-rowindex', '5');
    const cell = document.createElement('span');
    row.append(cell);
    expect(rowIndexFromTarget(cell)).toBe(3);
    row.setAttribute('aria-rowindex', '1');
    expect(rowIndexFromTarget(cell)).toBeNull();
    expect(rowIndexFromTarget(document.createElement('div'))).toBeNull();
  });
});

describe('actions catalogs', () => {
  type Json = { [k: string]: string | Json };
  const load = (loc: string): Json => JSON.parse(readFileSync(join(__dirname, '../../../messages', loc, 'actions.json'), 'utf8')) as Json;
  const flat = (o: Json, p = ''): [string, string][] => Object.entries(o).flatMap(([k, v]) => (typeof v === 'object' ? flat(v, `${p}${k}.`) : [[`${p}${k}`, v] as [string, string]]));
  const args = (s: string) => [...s.matchAll(/\{\s*([A-Za-z_]\w*)\s*[,}]/g)].map((m) => m[1]!).filter((a) => !['one', 'other', 'plural'].includes(a)).sort().join(',');

  it.each(['fr', 'pcm'])('%s has every English key with the same ICU arguments', (loc) => {
    const en = Object.fromEntries(flat(load('en')));
    const tr = Object.fromEntries(flat(load(loc)));
    expect(Object.keys(tr).sort()).toEqual(Object.keys(en).sort());
    for (const [k, v] of Object.entries(en)) expect(args(tr[k]!), k).toBe(args(v));
  });
});
