import type { NestExpressApplication } from '@nestjs/platform-express';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DbService } from '../src/core/db/db.service';
import { PASSWORD, rand, signup, startApp } from './helpers/app';

let app: NestExpressApplication;
const http = () => request(app.getHttpServer());

beforeAll(async () => {
  app = await startApp();
});
afterAll(async () => {
  await app.close();
});

describe('auth', () => {
  it('signup creates tenant, default programme, roles and standard metadata', async () => {
    const t = await signup(app);
    const me = await http().get('/api/v1/auth/me').set('Authorization', `Bearer ${t.token}`);
    expect(me.status).toBe(200);
    expect(me.body.data.memberships).toHaveLength(1);
    const objs = await http().get('/api/v1/metadata/objects').set('Authorization', `Bearer ${t.token}`).set('X-Kasuwa-Tenant', t.slug);
    const names = objs.body.data.map((o: { apiName: string }) => o.apiName);
    expect(names).toEqual(expect.arrayContaining(['company', 'person', 'opportunity', 'note', 'task', 'attachment', 'timelineActivity']));
    const tenant = await http().get('/api/v1/tenant').set('Authorization', `Bearer ${t.token}`).set('X-Kasuwa-Tenant', t.slug);
    expect(tenant.body.data.me.permissionFlags).toContain('DATA_MODEL');
    expect(tenant.body.data.me.programmeIds).toBe('*');
  });

  it('signs up without a workspace, keeps the phone and when the terms were accepted', async () => {
    const email = `p-${rand()}@x.dev`;
    const res = await http().post('/api/v1/auth/signup').send({ email, password: PASSWORD, name: 'No Workspace', phone: '+234 801-234-5678', acceptTerms: true });
    expect(res.status).toBe(201);
    expect(res.body.tenant).toBeNull();
    const me = await http().get('/api/v1/auth/me').set('Authorization', `Bearer ${res.body.accessToken}`);
    expect(me.status).toBe(200);
    expect(me.body.data.memberships).toEqual([]);
    const row = await app.get(DbService).withGlobalTx(async (tx) => (await tx.execute(sql`select phone, terms_accepted_at from "user" where lower(email) = ${email}`)).rows[0] as { phone: string; terms_accepted_at: unknown });
    expect(row.phone).toBe('+2348012345678');
    expect(row.terms_accepted_at).toBeTruthy();
    // The first workspace is created afterwards, from the signed-in account.
    const ws = await http().post('/api/v1/tenants').set('Authorization', `Bearer ${res.body.accessToken}`).send({ name: `Later ${rand(3)}` });
    expect(ws.status).toBe(201);
  });

  it('refuses sign-up without accepting the terms, or with a malformed phone', async () => {
    const base = { password: PASSWORD, name: 'x' };
    const noTerms = await http().post('/api/v1/auth/signup').send({ ...base, email: `t-${rand()}@x.dev` });
    expect(noTerms.status).toBe(400);
    expect(noTerms.body.errors[0].field).toBe('acceptTerms');
    const falseTerms = await http().post('/api/v1/auth/signup').send({ ...base, email: `t-${rand()}@x.dev`, acceptTerms: false });
    expect(falseTerms.status).toBe(400);
    const badPhone = await http().post('/api/v1/auth/signup').send({ ...base, email: `t-${rand()}@x.dev`, acceptTerms: true, phone: '08012345678' });
    expect(badPhone.status).toBe(400);
    expect(badPhone.body.errors[0].field).toBe('phone');
  });

  it('rejects duplicate email, weak password and bad login', async () => {
    const t = await signup(app);
    const dup = await http().post('/api/v1/auth/signup').send({ email: t.email.toUpperCase(), password: PASSWORD, name: 'x', acceptTerms: true, tenant: { name: 'Other Org' } });
    expect(dup.status).toBe(409);
    expect(dup.type).toBe('application/problem+json');
    const weak = await http().post('/api/v1/auth/signup').send({ email: `w-${rand()}@x.dev`, password: 'short', name: 'x', acceptTerms: true, tenant: { name: 'Weak Org' } });
    expect(weak.status).toBe(400);
    expect(weak.body.errors[0].field).toBe('password');
    const bad = await http().post('/api/v1/auth/login').send({ email: t.email, password: 'wrong-password' });
    expect(bad.status).toBe(401);
    const unknown = await http().post('/api/v1/auth/login').send({ email: `nobody-${rand()}@x.dev`, password: 'whatever12' }); // fresh each run: failures are counted per address and lock it after 10
    expect(unknown.status).toBe(401);
    expect(unknown.body.detail).toBe(bad.body.detail);
  });

  it('login works and tokens are ES256 JWTs', async () => {
    const t = await signup(app);
    const res = await http().post('/api/v1/auth/login').send({ email: t.email, password: PASSWORD });
    expect(res.status).toBe(200);
    const header = JSON.parse(Buffer.from(res.body.accessToken.split('.')[0], 'base64url').toString());
    expect(header.alg).toBe('ES256');
    const tampered = res.body.accessToken.slice(0, -4) + 'AAAA';
    const me = await http().get('/api/v1/auth/me').set('Authorization', `Bearer ${tampered}`);
    expect(me.status).toBe(401);
  });

  it('refresh rotates, tolerates a grace window, and detects reuse', async () => {
    const t = await signup(app);
    const first = t.cookie; // kasuwa_rt=<token>
    const r1 = await http().post('/api/v1/auth/refresh').set('Cookie', first);
    expect(r1.status).toBe(200);
    const second = (r1.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!;
    expect(second).not.toBe(first);
    // replaying the old token inside the grace window: new access token, no new cookie
    const grace = await http().post('/api/v1/auth/refresh').set('Cookie', first);
    expect(grace.status).toBe(200);
    expect(grace.headers['set-cookie']).toBeUndefined();
    // after the grace window the old token is treated as stolen: session revoked
    await app.get(DbService).db.execute(sql`update session set rotated_at = now() - interval '1 hour' where user_id = ${t.userId}`);
    const reuse = await http().post('/api/v1/auth/refresh').set('Cookie', first);
    expect(reuse.status).toBe(401);
    const afterRevoke = await http().post('/api/v1/auth/refresh').set('Cookie', second);
    expect(afterRevoke.status).toBe(401);
    const me = await http().get('/api/v1/auth/me').set('Authorization', `Bearer ${r1.body.accessToken}`);
    expect(me.status).toBe(401);
  });

  it('logout revokes the session', async () => {
    const t = await signup(app);
    const out = await http().post('/api/v1/auth/logout').set('Cookie', t.cookie);
    expect(out.status).toBe(204);
    expect((await http().post('/api/v1/auth/refresh').set('Cookie', t.cookie)).status).toBe(401);
    expect((await http().get('/api/v1/auth/me').set('Authorization', `Bearer ${t.token}`)).status).toBe(401);
  });

  it('TenantGuard: header required; non-members and unknown tenants get the same 403', async () => {
    const a = await signup(app);
    const b = await signup(app);
    const noHeader = await http().get('/api/v1/records/company').set('Authorization', `Bearer ${a.token}`);
    expect(noHeader.status).toBe(400);
    const wrongTenant = await http().get('/api/v1/records/company').set('Authorization', `Bearer ${a.token}`).set('X-Kasuwa-Tenant', b.slug);
    const missing = await http().get('/api/v1/records/company').set('Authorization', `Bearer ${a.token}`).set('X-Kasuwa-Tenant', 'no-such-tenant-xyz');
    expect(wrongTenant.status).toBe(403);
    expect(missing.status).toBe(403);
    expect(wrongTenant.body.detail).toBe(missing.body.detail);
    expect((await http().get('/api/v1/records/company').set('X-Kasuwa-Tenant', a.slug)).status).toBe(401);
  });

  it('a user can belong to several tenants', async () => {
    const a = await signup(app);
    const created = await http().post('/api/v1/tenants').set('Authorization', `Bearer ${a.token}`).send({ name: 'Second Workspace' });
    expect(created.status).toBe(201);
    const me = await http().get('/api/v1/auth/me').set('Authorization', `Bearer ${a.token}`);
    expect(me.body.data.memberships).toHaveLength(2);
  });

  it('signing key is stored encrypted', async () => {
    const r = await app.get(DbService).ownerDb.execute(sql`select private_jwk_enc from signing_key limit 1`);
    const enc = (r.rows[0] as { private_jwk_enc: string }).private_jwk_enc;
    expect(enc.startsWith('v1.')).toBe(true);
    expect(enc).not.toContain('"d"');
  });
});

describe('throttling', () => {
  it('limits repeated login attempts per IP', async () => {
    process.env.AUTH_THROTTLE_DISABLED = 'false';
    const app2 = await startApp();
    try {
      // A fresh email per attempt: S1's per-account progressive delay (1s, 2s, 4s, 5s…) would otherwise
      // dominate this loop and push it past the test timeout. This half only checks that spread IPs never 5xx.
      const freshEmail = () => `throttle-${Date.now()}-${Math.floor(Math.random() * 1e9)}@x.dev`;
      const statuses: number[] = [];
      for (let i = 0; i < 14; i++) {
        const r = await request(app2.getHttpServer()).post('/api/v1/auth/login').set('X-Forwarded-For', `10.9.${rand(1).length}.${Math.floor(Math.random() * 250)}`).send({ email: freshEmail(), password: 'nope-nope' });
        statuses.push(r.status);
      }
      // each request used a different forwarded IP only if trust proxy honours it; both outcomes must never be 5xx
      expect(statuses.every((s) => s === 401 || s === 429), `statuses: ${statuses.join(',')}`).toBe(true);
      // Same IP, fresh emails, fired concurrently: a 429 here can only come from the per-IP token bucket
      // (10/min), not from the per-account lockout.
      const same = (await Promise.all(Array.from({ length: 14 }, () =>
        request(app2.getHttpServer()).post('/api/v1/auth/login').set('X-Forwarded-For', '10.77.7.7').send({ email: freshEmail(), password: 'nope-nope' }),
      ))).map((r) => r.status);
      expect(same, `statuses: ${same.join(',')}`).toContain(429);
    } finally {
      process.env.AUTH_THROTTLE_DISABLED = 'true';
      await app2.close();
    }
  });
});
