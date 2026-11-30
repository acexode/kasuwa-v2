import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addMember, api, PASSWORD, signup, startApp, type TestTenant } from './helpers/app';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

let app: NestExpressApplication;
let t: TestTenant;
let A: ReturnType<typeof api>;
let other: TestTenant;
let B: ReturnType<typeof api>;

beforeAll(async () => {
  app = await startApp();
  t = await signup(app);
  A = api(app, t.token, t.slug);
  other = await signup(app);
  B = api(app, other.token, other.slug);
});
afterAll(async () => { await app.close(); });

describe('my profile', () => {
  it('returns the profile with defaults, the email and permission flags', async () => {
    const r = await A.get('/me/profile');
    expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({ email: t.email, name: 'Test User', preferences: {}, givenNames: [], avatarUrl: null });
    expect(r.body.data.permissionFlags).toContain('WORKSPACE');
    expect(r.body.data).not.toHaveProperty('password_hash');
  });

  it('supports flexible names: several given names, no family name', async () => {
    const r = await A.patch('/me/profile', { givenNames: ['Amina', 'Zainab', 'Bello'], familyName: null });
    expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({ name: 'Amina Zainab Bello', givenNames: ['Amina', 'Zainab', 'Bello'], familyName: null });
    const r2 = await A.patch('/me/profile', { name: 'Mina' });
    expect(r2.body.data.name).toBe('Mina');
  });

  it('stores avatar, locale, time zone and merged preferences; surfaces them on /auth/me', async () => {
    const r = await A.patch('/me/profile', { avatarUrl: PNG, locale: 'fr', timeZone: 'Europe/Paris', preferences: { theme: 'dark', timeFormat: '24h', labs: { a: true } } });
    expect(r.status).toBe(200);
    await A.patch('/me/profile', { preferences: { dateFormat: 'ymd', labs: { b: true } } });
    const me = await request(app.getHttpServer()).get('/api/v1/auth/me').set('Authorization', `Bearer ${t.token}`);
    expect(me.body.data.user).toMatchObject({ locale: 'fr', timeZone: 'Europe/Paris', avatarUrl: PNG });
    expect(me.body.data.user.preferences).toEqual({ theme: 'dark', timeFormat: '24h', dateFormat: 'ymd', labs: { a: true, b: true } });
  });

  it('rejects invalid input', async () => {
    for (const body of [{ timeZone: 'Mars/Base' }, { locale: 'xx' }, { avatarUrl: 'https://x.test/a.png' }, { avatarUrl: 'data:image/svg+xml;base64,AAAA' },
      { preferences: { theme: 'neon' } }, { preferences: { unknown: 1 } }, { givenNames: [''] }, { email: 'x@y.z' }]) {
      expect((await A.patch('/me/profile', body)).status, JSON.stringify(body)).toBe(400);
    }
  });

  it('accepts the three densities with the version stamp and rejects unknown ones', async () => {
    for (const density of ['compact', 'default', 'comfortable']) {
      expect((await A.patch('/me/profile', { preferences: { density, densityVersion: 2 } })).status, density).toBe(200);
    }
    const me = await request(app.getHttpServer()).get('/api/v1/auth/me').set('Authorization', `Bearer ${t.token}`);
    expect(me.body.data.user.preferences).toMatchObject({ density: 'comfortable', densityVersion: 2 });
    expect((await A.patch('/me/profile', { preferences: { density: 'roomy' } })).status).toBe(400);
    expect((await A.patch('/me/profile', { preferences: { densityVersion: 3 } })).status).toBe(400);
  });

  it('keeps users apart: B cannot see or change A', async () => {
    const b = await B.get('/me/profile');
    expect(b.body.data.email).toBe(other.email);
    expect(JSON.stringify(b.body)).not.toContain(t.email);
    expect(b.body.data.preferences).toEqual({});
    await B.patch('/me/profile', { name: 'Bee' });
    expect((await A.get('/me/profile')).body.data.name).toBe('Mina');
  });

  it('requires authentication', async () => {
    expect((await request(app.getHttpServer()).get('/api/v1/me/profile')).status).toBe(401);
  });
});

describe('change password', () => {
  it('rejects a wrong current password, a weak new one and the same password', async () => {
    expect((await A.post('/me/password', { currentPassword: 'nope-nope-nope', newPassword: 'a-much-better-passphrase' })).status).toBe(401);
    expect((await A.post('/me/password', { currentPassword: PASSWORD, newPassword: 'short' })).status).toBe(400);
    expect((await A.post('/me/password', { currentPassword: PASSWORD, newPassword: PASSWORD })).status).toBe(400);
  });

  it('changes the password; the old one stops working, the new one logs in; history blocks reuse', async () => {
    const m = await addMember(app, t);
    const M = api(app, m.token, t.slug);
    const next = 'a-much-better-passphrase';
    const r = await M.post('/me/password', { currentPassword: PASSWORD, newPassword: next, signOutOthers: true });
    expect(r.status).toBe(201);
    const login = (password: string) => request(app.getHttpServer()).post('/api/v1/auth/login').send({ email: m.email, password });
    expect((await login(PASSWORD)).status).toBe(401);
    expect((await login(next)).status).toBe(200);
    const again = await M.post('/me/password', { currentPassword: next, newPassword: PASSWORD });
    expect(again.status).toBe(400);
  });
});
