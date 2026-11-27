import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PermissionFlag } from '@kasuwa/shared';
import { DbService } from '../../core/db/db.service';
import { createTestTenant, dropTestTenant, makeDbService, TestTenant } from '../common/test-fixtures';
import { buildNavTree, wouldCycle } from './build-tree';
import { CommandsService, isCommandAvailable, type CommandItem } from './commands.service';
import { NavigationService } from './navigation.service';

describe('nav tree (pure)', () => {
  const mk = (id: string, parentId: string | null, position: number) => ({
    id, parentId, position, memberId: null, type: 'FOLDER' as const, label: id, icon: null, target: {},
  });
  it('nests and orders', () => {
    const tree = buildNavTree([mk('b', null, 2), mk('a', null, 1), mk('a2', 'a', 2), mk('a1', 'a', 1), mk('orphan', 'gone', 3)]);
    expect(tree.map((n) => n.id)).toEqual(['a', 'b', 'orphan']);
    expect(tree[0]!.children.map((n) => n.id)).toEqual(['a1', 'a2']);
  });
  it('detects cycles', () => {
    const items = [mk('a', null, 1), mk('b', 'a', 1), mk('c', 'b', 1)];
    expect(wouldCycle(items, 'a', 'c')).toBe(true);
    expect(wouldCycle(items, 'a', 'a')).toBe(true);
    expect(wouldCycle(items, 'c', 'a')).toBe(false);
  });
});

describe('command availability (pure)', () => {
  const cmd = (over: Partial<CommandItem>): CommandItem => ({
    id: '1', label: 'x', actionType: 'OPEN_LINK', actionConfig: {}, availability: 'GLOBAL', position: 0, isActive: true, ...over,
  });
  it('honours availability, object, selection and conditions', () => {
    expect(isCommandAvailable(cmd({}), {})).toBe(true);
    expect(isCommandAvailable(cmd({ isActive: false }), {})).toBe(false);
    expect(isCommandAvailable(cmd({ availability: 'OBJECT', objectId: 'o1' }), { objectId: 'o1' })).toBe(true);
    expect(isCommandAvailable(cmd({ availability: 'OBJECT', objectId: 'o1' }), { objectId: 'o2' })).toBe(false);
    expect(isCommandAvailable(cmd({ availability: 'SINGLE_RECORD' }), { recordIds: ['a', 'b'] })).toBe(false);
    expect(isCommandAvailable(cmd({ availability: 'SELECTION' }), { recordIds: ['a', 'b'] })).toBe(true);
    const cond = cmd({ availability: 'SINGLE_RECORD', conditionalAvailability: { stage: { eq: 'WON' } } });
    expect(isCommandAvailable(cond, { recordIds: ['a'], record: { stage: 'WON' } })).toBe(true);
    expect(isCommandAvailable(cond, { recordIds: ['a'], record: { stage: 'NEW' } })).toBe(false);
  });
});

describe('navigation and commands (integration)', () => {
  let dbs: DbService;
  let t: TestTenant;
  let nav: NavigationService;
  let cmds: CommandsService;
  beforeAll(async () => {
    dbs = makeDbService();
    nav = new NavigationService(dbs);
    cmds = new CommandsService(dbs);
    t = await createTestTenant(dbs);
  });
  afterAll(async () => {
    await dropTestTenant(dbs, t.tenantId);
    await dbs.onApplicationShutdown();
  });

  it('seeds defaults, keeps personal items private, toggles favourites', async () => {
    expect(await nav.seedDefaults(t.ctx())).toBeGreaterThan(1);
    expect(await nav.seedDefaults(t.ctx())).toBe(0);
    const folder = await nav.create(t.ctx(0), { type: 'FOLDER', label: 'Mine', target: {}, scope: 'member' });
    const view = await nav.create(t.ctx(0), { type: 'VIEW', label: 'Hot', target: { viewId: 'v' }, parentId: folder.id, scope: 'member' });
    const m0 = await nav.get(t.ctx(0));
    expect(m0.personal[0]!.children[0]!.id).toBe(view.id);
    expect((await nav.get(t.ctx(1))).personal).toEqual([]);
    await expect(nav.update(t.ctx(1), folder.id, { label: 'hijack' })).rejects.toThrow();
    await expect(nav.update(t.ctx(0), folder.id, { parentId: view.id })).rejects.toThrow(/under itself/);

    const rec = { object: 'company', recordId: crypto.randomUUID() };
    expect((await nav.toggleFavourite(t.ctx(0), rec, 'Acme')).favourite).toBe(true);
    expect((await nav.toggleFavourite(t.ctx(0), rec, 'Acme')).favourite).toBe(false);
  });

  it('only workspace admins edit tenant items', async () => {
    const noFlag = t.ctx(1, { permissionFlags: new Set<string>() });
    await expect(nav.create(noFlag, { type: 'LINK', label: 'x', target: { url: '/' }, scope: 'tenant' })).rejects.toThrow(/permission/i);
    const ok = await nav.create(t.ctx(0, { permissionFlags: new Set([PermissionFlag.WORKSPACE]) }), { type: 'LINK', label: 'Docs', target: { url: '/' }, scope: 'tenant' });
    expect(ok.memberId).toBeNull();
  });

  it('stores and filters commands', async () => {
    await cmds.create(t.ctx(), { label: 'Open docs', actionType: 'OPEN_LINK', actionConfig: { url: 'https://x' }, availability: 'GLOBAL', position: 1, isActive: true });
    await cmds.create(t.ctx(), { label: 'Bulk', actionType: 'RUN_WORKFLOW', actionConfig: { workflowId: 'w' }, availability: 'SELECTION', position: 2, isActive: true });
    expect((await cmds.list(t.ctx())).length).toBe(2);
    expect((await cmds.list(t.ctx(), {})).map((c) => c.label)).toEqual(['Open docs']);
    expect((await cmds.list(t.ctx(), { recordIds: ['a', 'b'] })).map((c) => c.label)).toEqual(['Open docs', 'Bulk']);
  });
});
