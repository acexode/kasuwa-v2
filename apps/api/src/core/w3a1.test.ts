import type { NestExpressApplication } from '@nestjs/platform-express';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MEMBER_DEFAULT_FLAGS, parseFieldSettings, PermissionFlag } from '@kasuwa/shared';
import { addMember, api, drainEvents, PASSWORD, rand, signup, startApp, type TestTenant } from '../../test/helpers/app';
import { AuthService } from './auth/auth.service';
import { DbService, row } from './db/db.service';
import { WorkerRegistry } from './events/worker-registry';
import { RedisService } from './redis/redis.module';
import { PermissionService } from './permissions/permission.service';
import { RecordWriteHookRegistry } from './records/write-hooks';
import { systemContext } from './request-context/request-context';

let app: NestExpressApplication;
let t: TestTenant;
let A: ReturnType<typeof api>;

beforeAll(async () => {
  app = await startApp();
  t = await signup(app);
  A = api(app, t.token, t.slug);
});
afterAll(async () => {
  await app.close();
});

describe('shared contracts', () => {
  it('Member defaults include file flags', () => {
    expect(MEMBER_DEFAULT_FLAGS).toEqual(expect.arrayContaining([PermissionFlag.UPLOAD_FILE, PermissionFlag.DOWNLOAD_FILE]));
  });
  it('formula settings accept rollups, text accepts autoNumber', () => {
    const roll = { childObject: 'billDoc', relationField: 'account', op: 'sum', field: 'amount' };
    expect(parseFieldSettings('FORMULA', { rollup: roll, resultType: 'number' }).success).toBe(true);
    expect(parseFieldSettings('FORMULA', {}).success).toBe(false);
    const ok = parseFieldSettings('TEXT', { autoNumber: { prefix: 'INV-', padding: 5, start: 1 } });
    expect(ok.success && ok.data.autoNumber).toEqual({ prefix: 'INV-', padding: 5, start: 1 });
  });
});

describe('request context in the database', () => {
  it('withTenantTx exposes member id and role ids to RLS helpers', async () => {
    const dbs = app.get(DbService);
    const roleIds = ['00000000-0000-0000-0000-0000000000aa', '00000000-0000-0000-0000-0000000000bb'];
    const ctx = { ...systemContext(t.tenantId), memberId: t.memberId, roleIds };
    const r = await dbs.withTenantTx(ctx, (tx) =>
      row<{ m: string; r: string; fm: string; fr: string }>(
        tx,
        sql`select current_setting('app.member_id') m, current_setting('app.role_ids') r,
          kasuwa_ctx_member_id()::text fm, array_to_string(kasuwa_ctx_role_ids(), ',') fr`,
      ),
    );
    expect(r!.m).toBe(t.memberId);
    expect(r!.fm).toBe(t.memberId);
    expect(r!.r).toBe(roleIds.join(','));
    expect(r!.fr).toBe(roleIds.join(','));
  });

  it('api-key style actors get their role ids (no member lookup)', async () => {
    const dbs = app.get(DbService);
    const perms = app.get(PermissionService);
    const grants = await dbs.withTenantTx(systemContext(t.tenantId), (tx) => perms.loadActorGrants(tx, t.tenantId, 'member', t.memberId));
    const ctx = { ...systemContext(t.tenantId, { type: 'api_key', id: '11111111-1111-1111-1111-111111111111' }), roleIds: grants.roleIds };
    const r = await dbs.withTenantTx(ctx, (tx) => row<{ fr: string }>(tx, sql`select array_to_string(kasuwa_ctx_role_ids(), ',') fr`));
    expect(r!.fr).toBe(grants.roleIds.join(','));
  });

  it('app actors never bypass permissions', async () => {
    const perms = app.get(PermissionService);
    const ctx = { ...systemContext(t.tenantId, { type: 'app', id: '22222222-2222-2222-2222-222222222222' }), roleIds: [] as string[] };
    await expect(perms.assertObject(ctx, 'company', 'read')).rejects.toThrow();
  });
});

describe('worker registry', () => {
  it('starts registered workers and stops them in reverse order', async () => {
    const reg = new WorkerRegistry();
    const log: string[] = [];
    reg.register({ name: 'a', start: () => { log.push('start a'); }, stop: () => { log.push('stop a'); } });
    reg.register({ name: 'b', start: async () => { log.push('start b'); }, stop: () => { log.push('stop b'); } });
    expect(() => reg.register({ name: 'a', start: () => undefined, stop: () => undefined })).toThrow();
    await reg.startAll();
    await reg.startAll();
    reg.register({ name: 'late', start: () => { log.push('start late'); }, stop: () => { log.push('stop late'); } });
    await new Promise((r) => setTimeout(r, 10));
    await reg.stopAll();
    expect(log).toEqual(['start a', 'start b', 'start late', 'stop late', 'stop b', 'stop a']);
  });
  it('reports every failed start after starting the rest', async () => {
    const reg = new WorkerRegistry();
    let ok = false;
    reg.register({ name: 'bad', start: () => { throw new Error('boom'); }, stop: () => undefined });
    reg.register({ name: 'good', start: () => { ok = true; }, stop: () => undefined });
    await expect(reg.startAll()).rejects.toThrow(/bad: boom/);
    expect(ok).toBe(true);
  });
  it('is provided by the core module', () => {
    expect(app.get(WorkerRegistry)).toBeInstanceOf(WorkerRegistry);
  });
});

describe('auth: post-auth hooks, tenant-scoped sessions, activity tracking', () => {
  it('runs hooks after signup and login and scopes the session to the chosen tenant', async () => {
    const auth = app.get(AuthService);
    const seen: { type: string; email: string; tenantId?: string }[] = [];
    auth.registerPostAuthHook({ name: 'w3a1-test', run: (e) => { seen.push({ type: e.type, email: e.email, tenantId: e.tenantId }); } });
    auth.registerPostAuthHook({ name: 'w3a1-throws', run: () => { throw new Error('ignored'); } });

    const email = `hook-${rand()}@test.kasuwa.dev`;
    const res = await request(app.getHttpServer()).post('/api/v1/auth/signup').send({ email, password: PASSWORD, name: 'Hook', acceptTerms: true, tenant: { name: `Hook ${rand(2)}` } });
    expect(res.status).toBe(201);
    expect(seen).toEqual([{ type: 'signup', email, tenantId: res.body.tenant.id }]);
    const dbs = app.get(DbService);
    const scoped = await dbs.withGlobalTx((tx) => row<{ scope_tenant_id: string }>(tx, sql`select scope_tenant_id from session where user_id = (select id from "user" where email = ${email})`));
    expect(scoped!.scope_tenant_id).toBe(res.body.tenant.id);

    const login = await request(app.getHttpServer()).post('/api/v1/auth/login').send({ email, password: PASSWORD, tenant: res.body.tenant.slug });
    expect(login.status).toBe(200);
    expect(seen[1]).toEqual({ type: 'login', email, tenantId: res.body.tenant.id });
    const plain = await request(app.getHttpServer()).post('/api/v1/auth/login').send({ email, password: PASSWORD });
    expect(plain.status).toBe(200);
    expect(seen[2]!.tenantId).toBeUndefined();
  });

  it('bumps session.last_active_at at most once a minute', async () => {
    const dbs = app.get(DbService);
    const q = () => dbs.withGlobalTx((tx) => row<{ t: string }>(tx, sql`select last_active_at::text t from session where user_id = ${t.userId} order by created_at desc limit 1`));
    const age = () => dbs.withGlobalTx((tx) => tx.execute(sql`update session set last_active_at = now() - interval '1 hour' where user_id = ${t.userId}`));
    const sid = (await dbs.withGlobalTx((tx) => row<{ id: string }>(tx, sql`select id from session where user_id = ${t.userId} order by created_at desc limit 1`)))!.id;
    await app.get(RedisService).client.del(`kasuwa:session-active:${sid}`);
    await age();
    const before = (await q())!.t;
    await A.get('/records/company');
    await new Promise((r) => setTimeout(r, 500));
    const after = (await q())!.t;
    expect(new Date(after).getTime()).toBeGreaterThan(new Date(before).getTime() + 30 * 60_000);
    // A second request inside the minute does not write again.
    await age();
    await A.get('/records/company');
    await new Promise((r) => setTimeout(r, 500));
    expect(new Date((await q())!.t).getTime()).toBeLessThan(Date.now() - 30 * 60_000);
  });
});

describe('records: formula fields, new aggregates, hooks, count skipping', () => {
  let objectId: string;
  const rec = (v: object) => A.post('/records/billDoc', v);

  beforeAll(async () => {
    const o = await A.post('/metadata/objects', { apiName: 'billDoc', labelSingular: 'Invoice', labelPlural: 'Invoices' });
    expect(o.status).toBe(201);
    objectId = o.body.data.id;
    const field = async (body: object) => {
      const r = await A.post(`/metadata/objects/${objectId}/fields`, body);
      expect(r.status, JSON.stringify(r.body)).toBe(201);
    };
    await field({ apiName: 'title', label: 'Title', type: 'TEXT' });
    await field({ apiName: 'qty', label: 'Qty', type: 'NUMBER' });
    await field({ apiName: 'price', label: 'Price', type: 'NUMBER' });
    await field({ apiName: 'paid', label: 'Paid', type: 'BOOLEAN' });
    await field({ apiName: 'effort', label: 'Effort', type: 'DURATION' });
    await field({ apiName: 'site', label: 'Site', type: 'GEOLOCATION' });
    await field({ apiName: 'total', label: 'Total', type: 'FORMULA', settings: { expression: 'qty * price', resultType: 'number' } });
    await field({ apiName: 'label', label: 'Label', type: 'FORMULA', settings: { expression: 'title & "!"', resultType: 'text', stored: true } });
    await field({ apiName: 'ref', label: 'Ref', type: 'TEXT', settings: { autoNumber: { prefix: 'INV-', padding: 4 } } });
  });

  it('returns, filters and sorts by query-time formulas', async () => {
    expect((await rec({ title: 'a', qty: 2, price: 5 })).status).toBe(201);
    expect((await rec({ title: 'b', qty: 1, price: 50, paid: true })).status).toBe(201);
    expect((await rec({ title: 'c', qty: 3, price: 10, paid: false })).status).toBe(201);
    const all = await A.get('/records/billDoc?sort=total:desc');
    expect(all.body.data.map((r: { total: number }) => r.total)).toEqual([50, 30, 10]);
    const big = await A.post('/records/billDoc/query', { filter: { total: { gte: 30 } }, sort: 'total:asc' });
    expect(big.body.data.map((r: { title: string }) => r.title)).toEqual(['c', 'b']);
    const one = await A.get(`/records/billDoc/${all.body.data[0].id}`);
    expect(one.body.data.total).toBe(50);
    const agg = await A.post('/records/billDoc/aggregate', { aggregates: [{ op: 'sum', field: 'total' }] });
    expect(agg.body.data[0].values.sum_total).toBe('90');
  });

  it('cannot write formula fields', async () => {
    const r = await rec({ title: 'x', total: 5 });
    expect(r.status).toBe(400);
  });

  it('supports DURATION and GEOLOCATION values and filters', async () => {
    const r = await rec({ title: 'geo', effort: 5400, site: { lat: 6.5, lng: 3.4, accuracy: 12 } });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.data.effort).toBe(5400);
    expect(r.body.data.site).toEqual({ lat: 6.5, lng: 3.4, accuracy: 12 });
    expect((await rec({ title: 'bad', site: { lat: 99, lng: 0 } })).status).toBe(400);
    expect((await rec({ title: 'bad', effort: -1 })).status).toBe(400);
    const f = await A.post('/records/billDoc/query', { filter: { 'site.lat': { gt: 6 }, effort: { gte: 3600 } } });
    expect(f.body.data.map((x: { title: string }) => x.title)).toEqual(['geo']);
  });

  it('extended aggregate ops', async () => {
    const agg = await A.post('/records/billDoc/aggregate', {
      aggregates: [
        { op: 'countUnique', field: 'qty', alias: 'uq' }, { op: 'countEmpty', field: 'paid', alias: 'ce' }, { op: 'countNotEmpty', field: 'paid', alias: 'cn' },
        { op: 'percentEmpty', field: 'paid', alias: 'pe' }, { op: 'percentNotEmpty', field: 'paid', alias: 'pn' },
        { op: 'countTrue', field: 'paid', alias: 'ct' }, { op: 'countFalse', field: 'paid', alias: 'cf' },
      ],
    });
    expect(agg.status, JSON.stringify(agg.body)).toBe(200);
    const v = agg.body.data[0].values;
    expect((await A.get('/records/billDoc')).body.totalCount).toBe(4);
    expect(v).toMatchObject({ uq: 3, ce: 2, cn: 2, pe: 50, pn: 50, ct: 1, cf: 1 });
    expect((await A.post('/records/billDoc/aggregate', { aggregates: [{ op: 'countTrue', field: 'qty' }] })).status).toBe(400);
  });

  it('skipCount omits the total', async () => {
    const r = await A.get('/records/billDoc?skipCount=true&limit=1');
    expect(r.body.totalCount).toBe(-1);
    expect(r.body.data).toHaveLength(1);
  });

  it('write hooks can rewrite the patch and assign values on their own authority', async () => {
    const hooks = app.get(RecordWriteHookRegistry);
    let n = 0;
    hooks.register({
      id: 'w3a1-autonumber', objects: ['billDoc'], ops: ['create', 'update'], order: 1,
      run(input) {
        if (input.op === 'create') input.system!.ref = `INV-${String(++n).padStart(4, '0')}`;
        if (input.patch.title === 'shout') input.patch.title = 'SHOUT';
      },
    });
    try {
      const c = await rec({ title: 'shout', qty: 1, price: 1 });
      expect(c.status, JSON.stringify(c.body)).toBe(201);
      expect(c.body.data.ref).toBe('INV-0001');
      expect(c.body.data.title).toBe('SHOUT');
      const u = await A.patch(`/records/billDoc/${c.body.data.id}`, { title: 'shout' });
      expect(u.body.data.title).toBe('SHOUT');
      expect(u.body.data.ref).toBe('INV-0001');
    } finally {
      hooks.unregister('w3a1-autonumber');
    }
  });

  it('timeline skips audit-disabled fields and never stores sensitive diffs', async () => {
    const dbs = app.get(DbService);
    const sensitive = await A.post(`/metadata/objects/${objectId}/fields`, { apiName: 'secret', label: 'Secret', type: 'TEXT', settings: { sensitive: true } });
    expect(sensitive.status).toBe(201);
    const quiet = await A.post(`/metadata/objects/${objectId}/fields`, { apiName: 'quiet', label: 'Quiet', type: 'TEXT' });
    await dbs.withTenantTx(systemContext(t.tenantId), (tx) => tx.execute(sql`update field_metadata set audit_disabled = true where id = ${quiet.body.data.id}`));
    const c = await rec({ title: 'tl', secret: 'one', quiet: 'one' });
    await drainEvents(app);
    const id = c.body.data.id as string;
    await A.patch(`/records/billDoc/${id}`, { title: 'tl2', secret: 'two', quiet: 'two' });
    await drainEvents(app);
    const act = await dbs.withTenantTx(systemContext(t.tenantId), (tx) =>
      row<{ properties: { diff: Record<string, unknown>; sensitiveFieldsChanged?: string[] } }>(
        tx,
        sql`select properties from timeline_activity where target_id = ${id} and name = 'billDoc.updated'`,
      ),
    );
    expect(Object.keys(act!.properties.diff)).toEqual(['title']);
    expect(act!.properties.sensitiveFieldsChanged).toEqual(['secret']);
    expect(JSON.stringify(act!.properties)).not.toContain('two');
  });
});

describe('member context', () => {
  it('a member token still works end to end (role ids flow into the transaction)', async () => {
    const m = await addMember(app, t, { role: 'Member', programmeIds: [t.programmeId] });
    const r = await api(app, m.token, t.slug).get('/records/company');
    expect(r.status).toBe(200);
  });
});
