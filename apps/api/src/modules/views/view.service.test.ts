import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createS2Fixture, type S2Fixture } from '../../../test/s2-fixture';
import { canSeeView } from './view-access';
import { defaultViewsFor, ViewService } from './view.service';
import { CreateViewSchema } from './view.schemas';

let fx: S2Fixture;
let svc: ViewService;
beforeAll(async () => {
  fx = await createS2Fixture();
  svc = new ViewService(fx.db);
});
afterAll(() => fx.close());

describe('canSeeView', () => {
  const base = { visibility: 'SHARED' as const, ownerMemberId: 'm1', sharedWith: { roles: [], teams: [], programmes: [] } };
  const ctx = { memberId: 'm2', roleIds: ['r1'], programmeIds: ['p1'], permissionFlags: new Set<string>() } as never;
  it('applies visibility rules', () => {
    expect(canSeeView(base, ctx)).toBe(true);
    expect(canSeeView({ ...base, visibility: 'PRIVATE' }, ctx)).toBe(false);
    expect(canSeeView({ ...base, sharedWith: { roles: ['r9'], teams: [], programmes: [] } }, ctx)).toBe(false);
    expect(canSeeView({ ...base, sharedWith: { roles: ['r1'], teams: [], programmes: [] } }, ctx)).toBe(true);
    expect(canSeeView({ ...base, sharedWith: { roles: [], teams: [], programmes: ['p1'] } }, ctx)).toBe(true);
    expect(canSeeView({ ...base, visibility: 'PRIVATE', ownerMemberId: 'm2' }, ctx)).toBe(true);
  });
});

describe('defaults', () => {
  it('seeds a Pipeline kanban for opportunities', () => {
    const v = defaultViewsFor({ apiName: 'opportunity', labelPlural: 'Opportunities' }, [{ apiName: 'stage', type: 'SELECT' }]);
    expect(v.map((x) => x.name)).toEqual(['All opportunities', 'Pipeline']);
    expect(v[1]!.settings.kanbanField).toBe('stage');
  });
});

describe('views (Postgres + RLS)', () => {
  it('seeds defaults on first list, once', async () => {
    const a = await svc.list(fx.ctx, fx.objects.opportunity);
    expect(a.map((v) => v.name)).toEqual(['All opportunities', 'Pipeline']);
    const again = await svc.list(fx.ctx, fx.objects.opportunity);
    expect(again.map((v) => v.id)).toEqual(a.map((v) => v.id));
  });

  it('creates, updates, duplicates, reorders and deletes', async () => {
    const created = await svc.create(fx.adminCtx, CreateViewSchema.parse({
      objectId: fx.objects.person, name: 'Lagos', type: 'TABLE', filter: { city: { eq: 'Lagos' } },
      sorts: [{ field: 'name', dir: 'asc' }], fields: [{ fieldId: fx.fieldIds['person.city'], position: 1, width: 200 }],
    }));
    expect(created.filter).toEqual({ city: { eq: 'Lagos' } });
    expect(created.fields).toHaveLength(1);

    const updated = await svc.update(fx.adminCtx, created.id, { name: 'Lagos 2', settings: { compact: true } });
    expect(updated.name).toBe('Lagos 2');
    expect(updated.settings).toEqual({ compact: true });
    expect(updated.filter).toEqual(created.filter);

    const dup = await svc.duplicate(fx.ctx, created.id);
    expect(dup.visibility).toBe('PRIVATE');
    expect(dup.ownerMemberId).toBe(fx.ctx.memberId);
    expect(dup.fields).toHaveLength(1);

    // a private copy is invisible to the admin, shared view is visible to both
    expect((await svc.list(fx.adminCtx, fx.objects.person)).some((v) => v.id === dup.id)).toBe(false);
    expect((await svc.list(fx.ctx, fx.objects.person)).some((v) => v.id === created.id)).toBe(true);

    await expect(svc.update(fx.ctx, created.id, { name: 'hijack' })).rejects.toThrow(/cannot edit/);
    await svc.update(fx.ctx, dup.id, { name: 'Mine' });

    const ids = (await svc.list(fx.adminCtx, fx.objects.person)).map((v) => v.id).reverse();
    await svc.reorder(fx.adminCtx, ids);
    expect((await svc.list(fx.adminCtx, fx.objects.person)).map((v) => v.id)).toEqual(ids);

    await svc.remove(fx.adminCtx, created.id);
    await expect(svc.get(fx.adminCtx, created.id)).rejects.toThrow(/not found/i);
  });

  it('requires the VIEWS flag to create shared views', async () => {
    await expect(svc.create(fx.ctx, CreateViewSchema.parse({ objectId: fx.objects.person, name: 'x' }))).rejects.toThrow(/VIEWS/);
    const priv = await svc.create(fx.ctx, CreateViewSchema.parse({ objectId: fx.objects.person, name: 'x', visibility: 'PRIVATE' }));
    expect(priv.visibility).toBe('PRIVATE');
  });

  it('keeps tenants isolated', async () => {
    const created = await svc.create(fx.adminCtx, CreateViewSchema.parse({ objectId: fx.objects.person, name: 'Secret' }));
    await expect(svc.get(fx.otherCtx, created.id)).rejects.toThrow(/not found/i);
    await expect(svc.update(fx.otherCtx, created.id, { name: 'x' })).rejects.toThrow();
  });

  it('manages favourites per member', async () => {
    const v = await svc.create(fx.adminCtx, CreateViewSchema.parse({ objectId: fx.objects.person, name: 'Fav me' }));
    await svc.addFavourite(fx.ctx, { kind: 'VIEW', viewId: v.id });
    await svc.addFavourite(fx.ctx, { kind: 'VIEW', viewId: v.id }); // idempotent
    await svc.addFavourite(fx.ctx, { kind: 'RECORD', objectId: fx.objects.person, recordId: '11111111-1111-4111-8111-111111111111' });
    const mine = await svc.listFavourites(fx.ctx);
    expect(mine).toHaveLength(2);
    expect(await svc.listFavourites(fx.adminCtx)).toHaveLength(0);
    await svc.removeFavourite(fx.adminCtx, (mine[0] as { id: string }).id); // not theirs: no-op
    expect(await svc.listFavourites(fx.ctx)).toHaveLength(2);
    await svc.removeFavourite(fx.ctx, (mine[0] as { id: string }).id);
    expect(await svc.listFavourites(fx.ctx)).toHaveLength(1);
  });
});
