import type { NestExpressApplication } from '@nestjs/platform-express';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DbService } from '../../src/core/db/db.service';
import { api, PASSWORD, signup, startApp, type TestTenant } from '../helpers/app';

let app: NestExpressApplication;
let t: TestTenant;
let A: ReturnType<typeof api>;
beforeAll(async () => {
  app = await startApp();
  t = await signup(app, 'W22B Expiry');
  A = api(app, t.token, t.slug);
});
afterAll(async () => { await app?.close(); });

const ageThePassword = (days: number) =>
  app.get(DbService).withGlobalTx((tx) => tx.execute(sql`update "user" set password_changed_at = now() - make_interval(days => ${days}) where id = ${t.userId}`));

describe('password expiry setting', () => {
  it('does nothing while expiry is off, however old the password is', async () => {
    await ageThePassword(400);
    expect((await A.get('/workspace')).status).toBe(200);
  });

  it('locks the workspace once the password is older than the limit, leaving the profile and password routes open', async () => {
    expect((await A.patch('/security/settings', { passwordExpiryDays: 90 })).status).toBe(200);
    const blocked = await A.get('/workspace');
    expect(blocked.status).toBe(403);
    expect(JSON.stringify(blocked.body)).toContain('password-expired');
    expect((await A.get('/me/profile')).status).toBe(200);
    expect((await A.post('/me/password', { currentPassword: PASSWORD, newPassword: 'a-brand-new-passphrase-1' })).status).toBe(201);
    expect((await A.get('/workspace')).status).toBe(200);
  });

  it('does not lock a password that is inside the limit', async () => {
    await ageThePassword(10);
    // The password cache is dropped on change; a fresh age within the limit stays open after the cache expires.
    expect((await A.patch('/security/settings', { passwordExpiryDays: 365 })).status).toBe(200);
    expect((await A.get('/workspace')).status).toBe(200);
  });
});
