import type { NestExpressApplication } from '@nestjs/platform-express';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DbService } from '../../src/core/db/db.service';
import { MAILER, type LogMailer } from '../../src/modules/messaging/mailer/mailer';
import { addMember, api, PASSWORD, rand, signup, startApp, type TestTenant } from '../helpers/app';

let app: NestExpressApplication;
let t: TestTenant;
let A: ReturnType<typeof api>;
const srv = () => app.getHttpServer();
const mail = () => app.get<LogMailer>(MAILER).sent as { to: string; subject: string; text?: string }[];
const fresh = () => `new-${rand()}@test.kasuwa.dev`;
const tokenFrom = (text: string) => text.split('/confirm-email/')[1]!.split(/\s/)[0]!;
const confirm = (token: string) => request(srv()).post('/api/v1/auth/email-change/confirm').send({ token });

async function requestChange(who: ReturnType<typeof api>, newEmail: string, currentPassword = PASSWORD) {
  return who.post('/me/email-change', { newEmail, currentPassword });
}
const lastLinkTo = (email: string) => tokenFrom(mail().filter((m) => m.to === email).at(-1)!.text!);

beforeAll(async () => {
  app = await startApp();
  t = await signup(app);
  A = api(app, t.token, t.slug);
});
afterAll(async () => {
  await app.close();
});

describe('verified email change', () => {
  it('mails a link to the new address and a notice to the old one, and changes nothing yet', async () => {
    const u = await signup(app);
    const next = fresh();
    const res = await requestChange(api(app, u.token, u.slug), next);
    expect(res.status).toBe(202);
    const toNew = mail().filter((m) => m.to === next);
    const toOld = mail().filter((m) => m.to === u.email);
    expect(toNew).toHaveLength(1);
    expect(toNew[0]!.text).toContain('/confirm-email/');
    expect(toOld.at(-1)!.text).toContain(next);
    expect(toOld.at(-1)!.text).not.toContain('/confirm-email/');
    const me = await api(app, u.token, u.slug).get('/me/profile');
    expect(me.body.data.email).toBe(u.email);
    const pending = await api(app, u.token, u.slug).get('/me/email-change');
    expect(pending.body.data.newEmail).toBe(next);
    expect(JSON.stringify(pending.body)).not.toContain(tokenFrom(toNew[0]!.text!));
  });

  it('applies on confirm: new email signs in, old one does not, sessions are retired, token is single-use', async () => {
    const u = await signup(app);
    const next = fresh();
    await requestChange(api(app, u.token, u.slug), next);
    const token = lastLinkTo(next);
    const ok = await confirm(token);
    expect(ok.status).toBe(200);
    expect(ok.body.data.email).toBe(next);

    // Existing refresh token no longer works; the old access token's session is revoked too.
    const refresh = await request(srv()).post('/api/v1/auth/refresh').set('Cookie', u.cookie);
    expect(refresh.status).toBe(401);
    expect((await api(app, u.token, u.slug).get('/me/profile')).status).toBe(401);

    const oldLogin = await request(srv()).post('/api/v1/auth/login').send({ email: u.email, password: PASSWORD });
    expect(oldLogin.status).toBe(401);
    const newLogin = await request(srv()).post('/api/v1/auth/login').send({ email: next, password: PASSWORD });
    expect(newLogin.status).toBe(200);
    const profile = await api(app, newLogin.body.accessToken, u.slug).get('/me/profile');
    expect(profile.body.data.email).toBe(next);
    expect(profile.body.data.emailVerifiedAt).not.toBeNull();

    expect((await confirm(token)).status).toBe(400); // single use
    expect(mail().filter((m) => m.to === u.email).some((m) => m.subject.includes('was changed'))).toBe(true);
  });

  it('rejects an expired token', async () => {
    const u = await signup(app);
    const next = fresh();
    await requestChange(api(app, u.token, u.slug), next);
    await app.get(DbService).withGlobalTx((tx) => tx.execute(sql`update email_change_request set expires_at = now() - interval '1 minute' where user_id = ${u.userId}`));
    expect((await confirm(lastLinkTo(next))).status).toBe(400);
    expect((await api(app, u.token, u.slug).get('/me/profile')).body.data.email).toBe(u.email);
  });

  it('makes a newer request supersede the older link, and cancel kills the pending one', async () => {
    const u = await signup(app);
    const U = api(app, u.token, u.slug);
    const a = fresh();
    const b = fresh();
    const c = fresh();
    await requestChange(U, a);
    await requestChange(U, b);
    expect((await confirm(lastLinkTo(a))).status).toBe(400);
    await requestChange(U, c);
    expect((await U.delete('/me/email-change')).status).toBe(204);
    expect((await confirm(lastLinkTo(c))).status).toBe(400);
    expect((await U.get('/me/email-change')).body.data).toBeNull();
  });

  it('requires the current password, a different and unused address, and a valid address', async () => {
    const u = await signup(app);
    const U = api(app, u.token, u.slug);
    expect((await requestChange(U, fresh(), 'wrong-password-123')).status).toBe(400);
    expect((await requestChange(U, u.email.toUpperCase())).status).toBe(400);
    expect((await requestChange(U, t.email)).status).toBe(409);
    expect((await requestChange(U, 'not-an-email')).status).toBe(400);
    expect((await request(srv()).post('/api/v1/me/email-change').send({ newEmail: fresh(), currentPassword: PASSWORD })).status).toBe(401);
  });

  it('refuses to confirm when the address was taken in the meantime', async () => {
    const u = await signup(app);
    const next = fresh();
    await requestChange(api(app, u.token, u.slug), next);
    await app.get(DbService).withGlobalTx((tx) => tx.execute(sql`insert into "user" (email, password_hash, name) values (${next}, 'x', 'Squatter')`));
    expect((await confirm(lastLinkTo(next))).status).toBe(409);
    expect((await api(app, u.token, u.slug).get('/me/profile')).body.data.email).toBe(u.email);
  });

  it('rate-limits requests per user', async () => {
    const u = await signup(app);
    const U = api(app, u.token, u.slug);
    for (let i = 0; i < 3; i += 1) expect((await requestChange(U, fresh())).status).toBe(202);
    expect((await requestChange(U, fresh())).status).toBe(429);
  });

  it('isolation: a user only sees and cancels their own pending request; guessed tokens fail', async () => {
    const u1 = await signup(app);
    const u2 = await signup(app);
    const e1 = fresh();
    await requestChange(api(app, u1.token, u1.slug), e1);
    expect((await api(app, u2.token, u2.slug).get('/me/email-change')).body.data).toBeNull();
    await api(app, u2.token, u2.slug).delete('/me/email-change');
    expect((await api(app, u1.token, u1.slug).get('/me/email-change')).body.data.newEmail).toBe(e1);
    // Another tenant's slug with this token cannot reach the request.
    expect((await api(app, u2.token, u1.slug).get('/me/email-change')).status).toBe(403);
    // A teammate in the same workspace is unaffected by u1's change.
    const mate = await addMember(app, u1);
    await confirm(lastLinkTo(e1));
    expect((await api(app, mate.token, u1.slug).get('/me/profile')).body.data.email).toBe(mate.email);
    expect((await confirm('x'.repeat(43))).status).toBe(400);
    expect((await confirm('short')).status).toBe(400);
  });
});

describe('/members route map', () => {
  it('serves the admin list and the directory at distinct paths; bare /members is not a route', async () => {
    const plain = await addMember(app, t, { role: 'Member' });
    const P = api(app, plain.token, t.slug);
    expect((await A.get('/members/admin')).status).toBe(200);
    expect((await P.get('/members/admin')).status).toBe(403);
    const dir = await P.get('/members/directory');
    expect(dir.status).toBe(200);
    expect(dir.body.data.length).toBeGreaterThan(0);
    expect((await A.get('/members')).status).toBe(404);
  });
});
