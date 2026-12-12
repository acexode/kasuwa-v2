import { createHmac } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DbService, row } from '../../src/core/db/db.service';
import { systemContext } from '../../src/core/request-context/request-context';
import { FAKE_DRIVERS } from '../../src/modules/channels/omnichannel.module';
import { AuditService } from '../../src/modules/audit/audit.service';
import { seatLimitMessage } from '../../src/modules/security/invitations.service';
import { TwoFactorService } from '../../src/modules/security/two-factor.service';
import { TransactionalMail } from '../../src/modules/messaging/transactional/transactional';
import { DailySummaryService } from '../../src/modules/wiring/daily-summary.service';
import { api, PASSWORD, rand, signup, startApp, type TestTenant } from '../helpers/app';
import type { FakeDriver } from '../../src/modules/channels/drivers/fake.driver';

let app: NestExpressApplication;
let t: TestTenant;
let A: ReturnType<typeof api>;
let db: DbService;
const tx = <T>(fn: Parameters<DbService['withTenantTx']>[1]) => db.withTenantTx(systemContext(t.tenantId), fn) as Promise<T>;

beforeAll(async () => {
  app = await startApp();
  db = app.get(DbService);
  t = await signup(app, 'W23A Org');
  A = api(app, t.token, t.slug);
});
afterAll(async () => { await app?.close(); });

describe('workspace subscription and card top-ups', () => {
  it('lists plans and starts on Free', async () => {
    const plans = await A.get('/billing/plans');
    expect(plans.body.data.map((p: { id: string }) => p.id)).toEqual(['free', 'starter', 'growth', 'scale']);
    const sub = await A.get('/billing/subscription');
    expect(sub.body.data.plan.id).toBe('free');
  });

  it('a top-up is an open invoice until the card payment is confirmed, then grants the credits once', async () => {
    const before = (await A.get('/usage/balance')).body.data.balance as number;
    const r = await A.post('/billing/topups', { credits: 1000 });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const inv = r.body.data;
    expect(inv.status).toBe('open');
    expect(inv.checkoutUrl).toMatch(/^https:\/\/pay\.invalid\//);
    expect(BigInt(inv.amountMinor)).toBe(100000n); // 1,000 credits at the default 100 minor units
    expect((await A.get('/usage/balance')).body.data.balance).toBe(before);

    expect((await A.post(`/billing/invoices/${inv.id}/simulate-payment`)).body.data.outcome).toBe('applied');
    expect((await A.post(`/billing/invoices/${inv.id}/simulate-payment`)).body.data.outcome).toBe('duplicate');
    expect((await A.get('/usage/balance')).body.data.balance).toBe(before + 1000);
    const list = (await A.get('/billing/invoices')).body.data as { id: string; status: string }[];
    expect(list.find((i) => i.id === inv.id)?.status).toBe('paid');
  });

  it('rejects tiny top-ups', async () => {
    expect((await A.post('/billing/topups', { credits: 5 })).status).toBe(422);
  });

  it('the gateway webhook needs a valid signature and an amount that covers the invoice', async () => {
    const inv = (await A.post('/billing/topups', { credits: 200 })).body.data;
    const ref = await tx<{ reference: string } | undefined>((x) => row<{ reference: string }>(x, sql`select reference from billing_invoice where id = ${inv.id}`));
    const send = (body: object, sig?: string) => {
      const raw = JSON.stringify(body);
      const good = createHmac('sha256', 'dev-platform-billing-secret').update(raw).digest('hex');
      return request(app.getHttpServer()).post('/api/v1/billing/webhooks/log').set('content-type', 'application/json').set('x-log-signature', sig ?? good).send(raw);
    };
    const event = { eventId: `e-${rand()}`, status: 'success', reference: ref!.reference, amountMinor: String(inv.amountMinor), currency: inv.currency };
    expect((await send(event, 'bad')).status).toBe(401);
    expect((await send({ ...event, amountMinor: '1' })).body.outcome).toBe('rejected');
    expect((await send(event)).body.outcome).toBe('applied');
    expect((await send(event)).body.outcome).toBe('duplicate');
    expect((await send({ ...event, reference: 'kbi_unknown' })).body.outcome).toBe('unknown_reference');
  });

  it('a paid plan switches on after payment, sets the seat limit and grants monthly credits; Free is immediate', async () => {
    const before = (await A.get('/usage/balance')).body.data.balance as number;
    const r = await A.post('/billing/subscription', { planId: 'starter' });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.data.switched).toBe(false);
    expect((await A.get('/billing/subscription')).body.data.plan.id).toBe('free');
    await A.post(`/billing/invoices/${r.body.data.invoice.id}/simulate-payment`);
    const sub = (await A.get('/billing/subscription')).body.data;
    expect(sub.plan.id).toBe('starter');
    expect(new Date(sub.periodEnd).getTime()).toBeGreaterThan(Date.now());
    expect((await A.get('/usage/balance')).body.data.balance).toBe(before + 5000);
    const lim = (await A.get('/usage/limits')).body.data as { metric: string; maxValue: number }[];
    expect(lim.find((l) => l.metric === 'seats')?.maxValue).toBe(10);

    const down = await A.post('/billing/subscription', { planId: 'free' });
    expect(down.body.data.switched).toBe(true);
    expect((await A.get('/billing/subscription')).body.data.plan.id).toBe('free');
    expect((await A.post('/billing/subscription', { planId: 'nope' })).status).toBe(404);
  });
});

describe('daily summary emails', () => {
  it('sends one email per member per day, only to people who opted in, and only when there is something to say', async () => {
    const send = vi.spyOn(app.get(TransactionalMail), 'send').mockResolvedValue(undefined as never);
    const summary = app.get(DailySummaryService);
    const now = new Date('2026-12-02T10:00:00Z');
    await db.withGlobalTx((g) => g.execute(sql`update "user" set time_zone = 'UTC' where id = ${t.userId}`));

    // Not opted in: nothing.
    await tx((x) => x.execute(sql`insert into notification (tenant_id, member_id, type, title, body, created_at) values (${t.tenantId}, ${t.memberId}, 'mention', 'Aisha mentioned you', 'On the Chisco deal', ${new Date('2026-12-02T08:00:00Z').toISOString()})`));
    expect(await summary.runForTenant(t.tenantId, now)).toBe(0);

    // Opted in for 07:00: one email with the notification; a second run the same day sends nothing.
    expect((await A.patch('/me/profile', { preferences: { notifications: { summary: { on: true, hour: 7 } } } })).status).toBe(200);
    expect(await summary.runForTenant(t.tenantId, now)).toBe(1);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]![3]).toMatchObject({ items: [{ title: 'Aisha mentioned you' }] });
    expect(await summary.runForTenant(t.tenantId, now)).toBe(0);

    // Before their hour: nothing; next day with nothing new: nothing.
    await tx((x) => x.execute(sql`delete from daily_summary_sent`));
    expect(await summary.runForTenant(t.tenantId, new Date('2026-12-02T05:00:00Z'))).toBe(0);
    expect(await summary.runForTenant(t.tenantId, new Date('2026-12-05T09:00:00Z'))).toBe(0);
    send.mockRestore();
  });
});

describe('SMS sign-in method', () => {
  it('needs a workspace SMS channel, proves the phone with a code, then works as a sign-in step', async () => {
    const twoFactor = app.get(TwoFactorService);
    const fake = app.get<Map<string, FakeDriver>>(FAKE_DRIVERS).get('SMS')!;
    fake.reset();
    const email = `sms-${rand()}@test.kasuwa.dev`;
    const reg = await request(app.getHttpServer()).post('/api/v1/auth/signup').send({ email, password: PASSWORD, name: 'Sms Person', acceptTerms: true, tenant: { name: 'W23A Sms' } });
    const tk = reg.body.accessToken as string;
    const me = await request(app.getHttpServer()).get('/api/v1/auth/me').set('Authorization', `Bearer ${tk}`);
    const userId = me.body.data.user.id as string;
    const slug = me.body.data.memberships[0].tenant.slug as string;
    const B = api(app, tk, slug);

    expect((await B.put('/me/security/sms/phone', { phone: '+2348012345678' })).status).toBe(204);
    // No SMS channel yet: a clear error, never a silent log line.
    const none = await B.post('/me/security/sms/send');
    expect(none.status).toBe(400);
    expect(JSON.stringify(none.body)).toContain('no active SMS channel');

    const acc = await B.post('/channels/accounts', { kind: 'SMS', provider: 'fake', name: 'Auth SMS', identifier: rand(3), credentials: { secret: 's', verifyToken: 'v' } });
    expect(acc.status, JSON.stringify(acc.body)).toBe(201);
    expect((await B.post('/me/security/sms/send')).status).toBe(204);
    const code = fake.sent.at(-1)!.msg.text!.match(/\d{6}/)![0];
    expect(fake.sent.at(-1)!.msg.to).toBe('+2348012345678');

    expect((await B.post('/me/security/sms/enable', { code: code === '000000' ? '111111' : '000000' })).status).toBe(400);
    expect((await B.post('/me/security/sms/enable', { code })).status).toBe(204);
    const st = (await B.get('/me/security/2fa')).body.data;
    expect(st).toMatchObject({ smsEnabled: true, enrolled: true });

    // Sign-in now asks for a second step and offers SMS only.
    const login = await request(app.getHttpServer()).post('/api/v1/auth/login').send({ email, password: PASSWORD });
    expect(login.status).toBe(202);
    expect(login.body.challenge.methods).toEqual({ code: false, sms: true });
    fake.reset();
    expect((await request(app.getHttpServer()).post('/api/v1/auth/2fa/sms').send({ token: login.body.challenge.token })).status).toBe(204);
    const loginCode = fake.sent.at(-1)!.msg.text!.match(/\d{6}/)![0];
    const verified = await request(app.getHttpServer()).post('/api/v1/auth/2fa/verify').send({ token: login.body.challenge.token, code: loginCode, method: 'sms' });
    expect(verified.status, JSON.stringify(verified.body)).toBe(200);
    expect(verified.body.accessToken).toBeTruthy();

    // Changing the number switches SMS off until the new one is proven.
    await B.put('/me/security/sms/phone', { phone: '+2348099999999' });
    expect((await B.get('/me/security/2fa')).body.data.smsEnabled).toBe(false);
    await expect(twoFactor.sendSmsCode(userId, 'login')).rejects.toThrow(/not turned on/);
  });
});

describe('locale chosen marker', () => {
  it('is false until the person picks a language, and then stays true', async () => {
    const email = `loc-${rand()}@test.kasuwa.dev`;
    const reg = await request(app.getHttpServer()).post('/api/v1/auth/signup').send({ email, password: PASSWORD, name: 'Loc Person', acceptTerms: true, tenant: { name: 'W23A Loc', defaultLocale: 'fr' } });
    const tk = reg.body.accessToken as string;
    const get = async () => (await request(app.getHttpServer()).get('/api/v1/auth/me').set('Authorization', `Bearer ${tk}`)).body.data.user as { locale: string; localeChosen: boolean };
    expect(await get()).toMatchObject({ locale: 'fr', localeChosen: false });
    const slug = (await request(app.getHttpServer()).get('/api/v1/auth/me').set('Authorization', `Bearer ${tk}`)).body.data.memberships[0].tenant.slug as string;
    await api(app, tk, slug).patch('/me/profile', { locale: 'en' });
    expect(await get()).toMatchObject({ locale: 'en', localeChosen: true });
  });
});

describe('seat limit blocks direct adds', () => {
  it('stops a single-sign-on or domain join once the seats are used', async () => {
    const setSeats = (n: number) => tx((x) => x.execute(sql`update usage_limit set max_value = ${n} where metric = 'seats' and kind = 'stock'`));
    await setSeats(1);
    expect(await tx<string | null>((x) => seatLimitMessage(x))).toContain('seat limit of 1');
    await setSeats(50);
    expect(await tx<string | null>((x) => seatLimitMessage(x))).toBeNull();
  });
});

describe('audit log names', () => {
  it('shows people by name, not id', async () => {
    await app.get(AuditService).log({ tenantId: t.tenantId, actor: { type: 'user', id: t.userId } }, 'settings.updated');
    const events = (await A.get('/audit/events?limit=50')).body.data as { actor: { type: string; id: string; name?: string } }[];
    const mine = events.filter((e) => e.actor.id === t.userId);
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.every((e) => e.actor.name === 'Test User')).toBe(true);
  });
});
