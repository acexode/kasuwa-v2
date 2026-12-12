import { randomBytes } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { hash } from '@node-rs/argon2';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { uuidv7 } from '@kasuwa/shared';
import { createApp } from '../../src/app.factory';
import { DbService, row } from '../../src/core/db/db.service';
import { OutboxDispatcher } from '../../src/core/events/dispatcher.service';
import { systemContext } from '../../src/core/request-context/request-context';

export const PASSWORD = 'correct-horse-battery';
export const rand = (n = 6): string => randomBytes(n).toString('hex');

export async function startApp(): Promise<NestExpressApplication> {
  const app = await createApp({ logger: false });
  await app.init();
  return app;
}

export type TestTenant = {
  tenantId: string;
  slug: string;
  userId: string;
  email: string;
  token: string;
  memberId: string;
  programmeId: string;
  cookie: string;
};

export async function signup(app: NestExpressApplication, name = `Org ${rand(3)}`): Promise<TestTenant> {
  const email = `u-${rand()}@test.kasuwa.dev`;
  const res = await request(app.getHttpServer()).post('/api/v1/auth/signup').send({ email, password: PASSWORD, name: 'Test User', acceptTerms: true, tenant: { name } });
  if (res.status !== 201) throw new Error(`signup failed: ${res.status} ${JSON.stringify(res.body)}`);
  const token = res.body.accessToken as string;
  const me = await request(app.getHttpServer()).get('/api/v1/auth/me').set('Authorization', `Bearer ${token}`);
  const m = me.body.data.memberships[0];
  const dbs = app.get(DbService);
  const ctx = systemContext(m.tenant.id);
  const programmeId = (await dbs.withTenantTx(ctx, (tx) => row<{ id: string }>(tx, sql`select id from programme where is_default`)))!.id;
  const cookie = (res.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!;
  return { tenantId: m.tenant.id, slug: m.tenant.slug, userId: me.body.data.user.id, email, token, memberId: m.memberId, programmeId, cookie };
}

/** Typed-ish request helper bound to a user and tenant. */
export function api(app: NestExpressApplication, token: string, slug: string) {
  const s = () => app.getHttpServer();
  const h = (r: request.Test) => r.set('Authorization', `Bearer ${token}`).set('X-Kasuwa-Tenant', slug);
  return {
    get: (path: string) => h(request(s()).get(`/api/v1${path}`)),
    post: (path: string, body?: object) => h(request(s()).post(`/api/v1${path}`)).send(body ?? {}),
    put: (path: string, body?: object) => h(request(s()).put(`/api/v1${path}`)).send(body ?? {}),
    patch: (path: string, body?: object) => h(request(s()).patch(`/api/v1${path}`)).send(body ?? {}),
    delete: (path: string) => h(request(s()).delete(`/api/v1${path}`)),
    raw: (method: 'get' | 'post' | 'put' | 'patch' | 'delete', path: string) => h(request(s())[method](`/api/v1${path}`)),
  };
}

/**
 * Adds a second user to an existing tenant directly in the database, holding the given role
 * ('Admin' | 'Member') and the given programmes. Returns a logged-in token.
 */
export async function addMember(
  app: NestExpressApplication,
  tenant: Pick<TestTenant, 'tenantId' | 'slug'>,
  opts: { role?: 'Admin' | 'Member'; programmeIds?: string[] } = {},
): Promise<{ token: string; userId: string; memberId: string; email: string }> {
  const dbs = app.get(DbService);
  const userId = uuidv7();
  const memberId = uuidv7();
  const email = `m-${rand()}@test.kasuwa.dev`;
  const pw = await hash(PASSWORD);
  await dbs.withTenantTx(systemContext(tenant.tenantId), async (tx) => {
    await tx.execute(sql`insert into "user" (id, email, password_hash, name) values (${userId}, ${email}, ${pw}, 'Member')`);
    await tx.execute(sql`insert into tenant_member (id, tenant_id, user_id) values (${memberId}, ${tenant.tenantId}, ${userId})`);
    const role = await row<{ id: string }>(tx, sql`select id from role where label = ${opts.role ?? 'Member'}`);
    await tx.execute(sql`insert into role_assignment (tenant_id, role_id, target_type, target_id) values (${tenant.tenantId}, ${role!.id}, 'member', ${memberId})`);
    for (const p of opts.programmeIds ?? []) {
      await tx.execute(sql`insert into programme_member (tenant_id, programme_id, user_id) values (${tenant.tenantId}, ${p}, ${userId})`);
    }
  });
  const res = await request(app.getHttpServer()).post('/api/v1/auth/login').send({ email, password: PASSWORD });
  return { token: res.body.accessToken as string, userId, memberId, email };
}

/** Creates an extra programme and returns its id. */
export async function addProgramme(app: NestExpressApplication, tenantId: string, name = `P-${rand(2)}`): Promise<string> {
  const dbs = app.get(DbService);
  const id = uuidv7();
  await dbs.withTenantTx({ ...systemContext(tenantId) }, async (tx) => {
    const bu = await row<{ id: string }>(tx, sql`select id from business_unit where is_default`);
    await tx.execute(sql`insert into programme (id, tenant_id, business_unit_id, name, slug) values (${id}, ${tenantId}, ${bu!.id}, ${name}, ${`p-${rand(4)}`})`);
  });
  return id;
}

/** Runs pending outbox events through the subscribers in-process (no BullMQ). */
export async function drainEvents(app: NestExpressApplication): Promise<number> {
  const d = app.get(OutboxDispatcher);
  let total = 0;
  for (;;) {
    const n = await d.dispatchPending({ inline: true });
    total += n;
    if (!n) return total;
  }
}
