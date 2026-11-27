import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DbService } from '../../core/db/db.service';
import { createTestTenant, dropTestTenant, makeDbService, TestTenant } from '../common/test-fixtures';
import { applyConditionalDisplay, layoutScore, resolveLayout } from './resolve-layout';
import { LayoutsService } from './layouts.service';
import type { Layout } from './layout.types';

const base = { roleIds: [], programmeIds: [], recordTypeId: null, isDefault: false };

describe('resolveLayout (pure)', () => {
  it('prefers record type over role over programme over default', () => {
    const def = { ...base, isDefault: true, name: 'def' };
    const prog = { ...base, programmeIds: ['p1'], name: 'prog' };
    const role = { ...base, roleIds: ['r1'], name: 'role' };
    const rt = { ...base, recordTypeId: 'rt1', name: 'rt' };
    const input = { roleIds: ['r1'], programmeIds: ['p1'], recordTypeId: 'rt1' };
    expect(resolveLayout([def, prog, role, rt], input)?.name).toBe('rt');
    expect(resolveLayout([def, prog, role], input)?.name).toBe('role');
    expect(resolveLayout([def, prog], input)?.name).toBe('prog');
    expect(resolveLayout([def, prog, role, rt], { roleIds: [], programmeIds: ['p2'], recordTypeId: null })?.name).toBe('def');
  });

  it('a custom layout without restrictions beats the seeded default', () => {
    const def = { ...base, isDefault: true, name: 'def' };
    const custom = { ...base, name: 'custom' };
    expect(resolveLayout([def, custom], { roleIds: [], programmeIds: '*' })?.name).toBe('custom');
    expect(resolveLayout([custom, def], { roleIds: [], programmeIds: '*' })?.name).toBe('custom');
  });

  it('excludes layouts whose restrictions do not match', () => {
    expect(layoutScore({ ...base, roleIds: ['r2'] }, { roleIds: ['r1'], programmeIds: '*' })).toBe(-1);
    expect(layoutScore({ ...base, programmeIds: ['p1'] }, { roleIds: [], programmeIds: '*' })).toBe(1);
    expect(resolveLayout([], { roleIds: [], programmeIds: '*' })).toBeNull();
  });

  it('hides widgets whose conditional display fails', () => {
    const layout: Layout = {
      id: 'l', name: 'l', type: 'RECORD_PAGE', objectId: null, recordTypeId: null, roleIds: [], programmeIds: [], isDefault: false,
      tabs: [{ id: 't', title: 'T', layoutMode: 'vertical', position: 0, widgets: [
        { id: 'a', type: 'NOTES', title: '', config: {}, grid: { x: 0, y: 0, w: 1, h: 1 }, position: 0, conditionalDisplay: { stage: { eq: 'WON' } } },
        { id: 'b', type: 'TASKS', title: '', config: {}, grid: { x: 0, y: 0, w: 1, h: 1 }, position: 1 },
      ] }],
    };
    expect(applyConditionalDisplay(layout, { stage: 'NEW' }).tabs[0]!.widgets.map((w) => w.id)).toEqual(['b']);
    expect(applyConditionalDisplay(layout, { stage: 'WON' }).tabs[0]!.widgets.map((w) => w.id)).toEqual(['a', 'b']);
  });
});

describe('LayoutsService (integration)', () => {
  let dbs: DbService;
  let t: TestTenant;
  let other: TestTenant;
  let svc: LayoutsService;

  beforeAll(async () => {
    dbs = makeDbService();
    svc = new LayoutsService(dbs);
    t = await createTestTenant(dbs);
    other = await createTestTenant(dbs);
  });
  afterAll(async () => {
    await dropTestTenant(dbs, t.tenantId);
    await dropTestTenant(dbs, other.tenantId);
    await dbs.onApplicationShutdown();
  });

  it('seeds defaults once per object and resolves the default', async () => {
    expect(await svc.seedDefaults(t.ctx())).toBe(2);
    expect(await svc.seedDefaults(t.ctx())).toBe(0);
    const l = await svc.resolve(t.ctx(), { type: 'RECORD_PAGE', objectId: t.objectIds.company! });
    expect(l?.isDefault).toBe(true);
    expect(l?.tabs.map((x) => x.title)).toContain('Timeline');
  });

  it('a role-specific layout wins for that role only; update replaces tabs; default cannot be deleted', async () => {
    const roleId = crypto.randomUUID();
    const created = await svc.create(t.ctx(), {
      name: 'Sales', type: 'RECORD_PAGE', objectId: t.objectIds.company, roleIds: [roleId], programmeIds: [],
      tabs: [{ title: 'Only', layoutMode: 'grid', position: 0, widgets: [{ type: 'NOTES', title: 'n', config: {}, grid: { x: 0, y: 0, w: 6, h: 4 }, position: 0 }] }],
    });
    const asRole = await svc.resolve(t.ctx(0, { roleIds: [roleId] }), { type: 'RECORD_PAGE', objectId: t.objectIds.company! });
    expect(asRole?.id).toBe(created.id);
    const asOther = await svc.resolve(t.ctx(), { type: 'RECORD_PAGE', objectId: t.objectIds.company! });
    expect(asOther?.id).not.toBe(created.id);

    const updated = await svc.update(t.ctx(), created.id, {
      name: 'Sales v2', type: 'RECORD_PAGE', objectId: t.objectIds.company, roleIds: [roleId], programmeIds: [],
      tabs: [{ title: 'A', layoutMode: 'vertical', position: 0, widgets: [] }, { title: 'B', layoutMode: 'vertical', position: 1, widgets: [] }],
    });
    expect(updated.tabs.map((x) => x.title)).toEqual(['A', 'B']);

    await svc.remove(t.ctx(), created.id);
    await expect(svc.get(t.ctx(), created.id)).rejects.toThrow();
    const def = (await svc.list(t.ctx(), { type: 'RECORD_PAGE' })).find((l) => l.isDefault)!;
    await expect(svc.remove(t.ctx(), def.id)).rejects.toThrow();
  });

  it('is isolated per tenant (RLS)', async () => {
    const mine = await svc.list(t.ctx());
    expect(mine.length).toBeGreaterThan(0);
    expect(await svc.list(other.ctx())).toEqual([]);
    await expect(svc.get(other.ctx(), mine[0]!.id)).rejects.toThrow();
  });
});
