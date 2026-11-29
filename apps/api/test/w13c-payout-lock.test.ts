import { createHmac } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DbService, rows } from '../src/core/db/db.service';
import { systemContext } from '../src/core/request-context/request-context';
import { AuditService } from '../src/modules/audit/audit.service';
import { ForecastRemindersService } from '../src/modules/forecasting/forecast-reminders.service';
import { api, signup, startApp, type TestTenant } from './helpers/app';

let app: NestExpressApplication;
let t: TestTenant;
let A: ReturnType<typeof api>;
let other: ReturnType<typeof api>;

beforeAll(async () => {
  app = await startApp();
  t = await signup(app);
  const o = await signup(app);
  A = api(app, t.token, t.slug);
  other = api(app, o.token, o.slug);
});
afterAll(async () => {
  await app.close();
});

const SECRET = 'whsec_w13c';
const hook = (body: object) => request(app.getHttpServer()).post(`/api/v1/payments/webhooks/log/${t.slug}`).set('x-log-signature', createHmac('sha256', SECRET).update(JSON.stringify(body)).digest('hex')).send(body);

async function paidInvoice(amountMinor: string, event: Record<string, unknown>): Promise<string> {
  const companyId = (await A.post('/records/company', { name: `Co ${Math.random()}` })).body.data.id;
  const inv = await A.post('/invoices', { companyId, currency: 'NGN', lines: [{ description: 'Seats', quantity: 1, unitPriceMinor: amountMinor }] });
  await A.post(`/invoices/${inv.body.data.id}/issue`);
  const link = await A.post('/payment-links', { invoiceId: inv.body.data.id, provider: 'log' });
  const ref = link.body.data.reference as string;
  const res = await hook({ eventId: `evt-${ref}`, status: 'success', reference: ref, amountMinor, currency: 'NGN', ...event });
  expect(res.body.outcome).toBe('applied');
  return ref;
}

const paymentOf = async (reference: string) => (await A.post('/records/payment/query', { filter: { reference: { eq: reference } } })).body.data[0];

describe('provider fees and the settlement account', () => {
  it('stores the fee the provider reported, and calculates it from fee terms when none is reported', async () => {
    expect((await A.put('/payments/providers/log', { secret: SECRET })).status).toBe(200);
    const reported = await paidInvoice('10000000', { feeMinor: '150000' });
    expect(await paymentOf(reported)).toMatchObject({ feeMinor: 150000, feeSource: 'PROVIDER' });
    // No terms yet and no reported fee: unknown, not zero.
    const unknown = await paidInvoice('10000000', {});
    expect((await paymentOf(unknown)).feeMinor).toBeNull();

    const terms = await A.put('/payments/providers/log/fees', { percentBps: 150, flatMinor: '10000', capMinor: '500000' });
    expect(terms.status).toBe(200);
    const list = (await A.get('/payments/providers')).body.data.find((p: { provider: string }) => p.provider === 'log');
    expect(list).toMatchObject({ feePercentBps: 150, feeFlatMinor: '10000', feeCapMinor: '500000', configured: true });
    const calculated = await paidInvoice('10000000', {});
    expect(await paymentOf(calculated)).toMatchObject({ feeMinor: 160000, feeSource: 'CALCULATED' });
    const capped = await paidInvoice('90000000', {});
    expect(await paymentOf(capped)).toMatchObject({ feeMinor: 500000, feeSource: 'CALCULATED' });
    // Changing the terms did not drop the stored key, and a reported fee still wins.
    const again = await paidInvoice('10000000', { feeMinor: '1' });
    expect((await paymentOf(again)).feeSource).toBe('PROVIDER');
  });

  it('keeps only the bank name and the last four digits', async () => {
    expect((await A.put('/payments/settlement', { bankName: 'GTBank', accountLast4: '0123456789', payoutTime: '06:00' })).status).toBe(400);
    expect((await A.put('/payments/settlement', { bankName: 'GTBank', accountLast4: '44', payoutTime: '06:00' })).status).toBe(400);
    expect((await A.put('/payments/settlement', { bankName: 'GTBank', accountLast4: '4471', payoutTime: '25:00' })).status).toBe(400);
    const ok = await A.put('/payments/settlement', { bankName: 'GTBank', accountLast4: '4471', payoutTime: '06:00', payoutDays: 'DAILY' });
    expect(ok.status).toBe(200);
    expect(ok.body.data).toMatchObject({ bankName: 'GTBank', accountLast4: '4471', payoutTime: '06:00', timeZone: 'Africa/Lagos' });
    const db = app.get(DbService);
    const stored = await db.withTenantTx(systemContext(t.tenantId), (tx) => rows<Record<string, unknown>>(tx, sql`select * from payment_settlement`));
    expect(Object.keys(stored[0]!).sort()).toEqual(['account_last4', 'bank_name', 'payout_days', 'payout_time', 'tenant_id', 'time_zone', 'updated_at']);
  });

  it('shows gross, fees, refunds and net with the arrival time on the Payments overview', async () => {
    const o = (await A.get('/payments/reconciliation')).body.data;
    expect(o.settlement).toEqual({ bankName: 'GTBank', accountLast4: '4471', payoutTime: '06:00', payoutDays: 'DAILY' });
    const p = o.payout;
    // 10m x4 + 90m = 130m received. Fees: reported 150000, calculated 160000, capped 500000, reported 1. The payment with no fee counts for nothing but is flagged.
    expect(p.grossMinor).toBe('130000000');
    expect(p.feesMinor).toBe('810001');
    expect(p.refundsMinor).toBe('0');
    expect(BigInt(p.netMinor)).toBe(130000000n - 810001n);
    expect(p.feesUnknown).toBe(true);
    expect(new Date(p.arrivesAt).getTime()).toBeGreaterThan(Date.now());
    expect(new Date(p.arrivesAt).toISOString().slice(11, 16)).toBe('05:00');
  });

  it('subtracts refunds and their fees from the payout', async () => {
    const db = app.get(DbService);
    await db.withTenantTx(systemContext(t.tenantId), (tx) => tx.execute(sql`insert into payment (tenant_id, amount, provider, reference, status, paid_at, fee_minor, fee_source)
      values (${t.tenantId}, ${JSON.stringify({ amountMinor: '5000000', currencyCode: 'NGN' })}::jsonb, 'log', 'refund-1', 'REFUNDED', now(), 20000, 'PROVIDER')`));
    const p = (await A.get('/payments/reconciliation')).body.data.payout;
    expect(p.refundsMinor).toBe('5000000');
    expect(p.feesMinor).toBe('830001');
    expect(BigInt(p.netMinor)).toBe(130000000n - 5000000n - 830001n);
  });

  it('is invisible to another tenant', async () => {
    expect((await other.get('/payments/settlement')).body.data).toBeNull();
    const o = (await other.get('/payments/reconciliation')).body.data;
    expect(o.payout.grossMinor).toBe('0');
    expect(o.settlement).toBeNull();
  });
});

describe('forecast submission lock', () => {
  let past: string;
  let future: string;

  beforeAll(async () => {
    expect((await A.put('/fiscal/calendar', { kind: 'STANDARD', startMonth: 1, years: [2020, 2099] })).status).toBe(200);
    const q = (await A.get('/fiscal/periods?kind=QUARTER')).body.data as { id: string; startsOn: string }[];
    past = q.find((p) => p.startsOn.startsWith('2020-01-01'))!.id;
    future = q.find((p) => p.startsOn.startsWith('2099-10-01'))!.id;
  });

  it('computes the default lock from the weekday, time and weeks before the end', async () => {
    const l = (await A.get(`/forecast/periods/${future}/lock`)).body.data;
    // Q4 2099 ends Thursday 31 Dec; four weeks before is Thu 3 Dec; the next Friday is 4 Dec, 17:00 Lagos.
    expect(l).toMatchObject({ lockAt: '2099-12-04T16:00:00.000Z', custom: false, locked: false });
    expect((await A.put('/forecast/settings', { lockWeekday: 4, lockTime: '12:30' })).status).toBe(200);
    expect((await A.get(`/forecast/periods/${future}/lock`)).body.data.lockAt).toBe('2099-12-03T11:30:00.000Z');
    expect((await A.put('/forecast/settings', { lockWeekday: 5, lockTime: '17:00' })).status).toBe(200);
    expect((await A.put('/forecast/settings', { lockTime: '9am' })).status).toBe(400);
  });

  it('rejects submissions and adjustments after the lock, until a manager reopens, and audits the reopen', async () => {
    const adjust = { periodId: past, memberId: t.memberId, category: 'COMMIT', amountMinor: 100 };
    expect((await A.get(`/forecast/periods/${past}/lock`)).body.data.locked).toBe(true);
    const sub = await A.post('/forecast/submissions', { periodId: past });
    expect(sub.status).toBe(409);
    expect(JSON.stringify(sub.body)).toMatch(/locked/i);
    expect((await A.post('/forecast/adjustments', adjust)).status).toBe(409);

    const re = await A.post(`/forecast/periods/${past}/reopen`, { hours: 24, reason: 'Late deal from Kano' });
    expect(re.status).toBe(200);
    expect(re.body.data).toMatchObject({ locked: false, reopenReason: 'Late deal from Kano', reopenedBy: t.memberId });
    expect((await A.post('/forecast/submissions', { periodId: past })).status).toBe(200);
    expect((await A.post('/forecast/adjustments', adjust)).status).toBe(201);
    // Reopening something that is not locked is refused.
    expect((await A.post(`/forecast/periods/${future}/reopen`, {})).status).toBe(409);

    const audit = await app.get(AuditService).query(t.tenantId, { type: 'admin.forecast_period_reopened' });
    expect(audit.data).toHaveLength(1);
    expect(audit.data[0]!.payload).toMatchObject({ reason: 'Late deal from Kano', period: expect.any(String) });
    expect(audit.data[0]!.actor.id).toBeTruthy();
  });

  it('locks again once the reopen window passes', async () => {
    const db = app.get(DbService);
    await db.withTenantTx(systemContext(t.tenantId), (tx) => tx.execute(sql`update forecast_period_lock set reopened_until = now() - interval '1 minute' where period_id = ${past}`));
    expect((await A.get(`/forecast/periods/${past}/lock`)).body.data).toMatchObject({ locked: true, reopenedUntil: null });
    expect((await A.post('/forecast/submissions', { periodId: past })).status).toBe(409);
  });

  it('lets an admin fix the lock date of one period and clear it again', async () => {
    const set = await A.put(`/forecast/periods/${future}/lock`, { lockAt: '2000-01-01T00:00:00Z' });
    expect(set.body.data).toMatchObject({ custom: true, locked: true });
    expect((await A.post('/forecast/submissions', { periodId: future })).status).toBe(409);
    const cleared = await A.put(`/forecast/periods/${future}/lock`, { lockAt: null });
    expect(cleared.body.data).toMatchObject({ custom: false, locked: false });
    expect((await A.post('/forecast/submissions', { periodId: future })).status).toBe(200);
  });

  it('is invisible to another tenant', async () => {
    expect((await other.get(`/forecast/periods/${past}/lock`)).status).toBe(404);
    expect((await other.post(`/forecast/periods/${past}/reopen`, {})).status).toBe(404);
  });
});

describe('forecast reminders', () => {
  it('reminds reps who have not submitted before the lock, once a day, and shows it on the forecast', async () => {
    const year = new Date().getUTCFullYear();
    expect((await A.put('/fiscal/calendar', { kind: 'STANDARD', startMonth: 1, years: [year] })).status).toBe(200);
    const q = (await A.get('/fiscal/current?kind=QUARTER')).body.data.id as string;
    await A.post('/records/quota', { name: 'Q', ownerType: 'USER', ownerId: t.memberId, periodId: q, amountMinor: 9_000_000 });
    const svc = app.get(ForecastRemindersService);
    const now = new Date();

    // Lock a week away with a 48 hour window: nothing yet.
    await A.put(`/forecast/periods/${q}/lock`, { lockAt: new Date(now.getTime() + 7 * 86_400_000).toISOString() });
    expect(await svc.runTenant(t.tenantId, now)).toBe(0);

    // Inside the window: one reminder, then none on the next run.
    await A.put(`/forecast/periods/${q}/lock`, { lockAt: new Date(now.getTime() + 10 * 3_600_000).toISOString() });
    expect(await svc.runTenant(t.tenantId, now)).toBe(1);
    expect(await svc.runTenant(t.tenantId, new Date(now.getTime() + 3_600_000))).toBe(0);
    const inbox = (await A.get('/notifications')).body.data as { type: string; title: string; link: string }[];
    expect(inbox.filter((n) => n.type === 'forecast.lock_reminder')).toHaveLength(1);
    expect(inbox.find((n) => n.type === 'forecast.lock_reminder')!.link).toBe(`/${t.slug}/revenue/forecast`);
    const f = (await A.get(`/forecast?periodId=${q}`)).body.data;
    expect(f.reminders).toHaveLength(1);
    expect(f.reminders[0].memberId).toBe(t.memberId);
    expect(f.lock).toMatchObject({ locked: false });

    // The next day, still not submitted: reminded again. Once submitted: never.
    const tomorrow = new Date(now.getTime() + 24 * 3_600_000);
    await A.put(`/forecast/periods/${q}/lock`, { lockAt: new Date(tomorrow.getTime() + 10 * 3_600_000).toISOString() });
    expect(await svc.runTenant(t.tenantId, tomorrow)).toBe(1);
    expect((await A.post('/forecast/submissions', { periodId: q })).status).toBe(200);
    await A.put(`/forecast/periods/${q}/lock`, { lockAt: new Date(tomorrow.getTime() + 30 * 3_600_000).toISOString() });
    expect(await svc.runTenant(t.tenantId, new Date(tomorrow.getTime() + 26 * 3_600_000))).toBe(0);
  });

  it('lets a manager nudge reps early, but not twice in a day and not after the lock', async () => {
    const b = await signup(app);
    const B = api(app, b.token, b.slug);
    const year = new Date().getUTCFullYear();
    expect((await B.put('/fiscal/calendar', { kind: 'STANDARD', startMonth: 1, years: [year] })).status).toBe(200);
    const q = (await B.get('/fiscal/current?kind=QUARTER')).body.data.id as string;
    await B.post('/records/quota', { name: 'Q', ownerType: 'USER', ownerId: b.memberId, periodId: q, amountMinor: 9_000_000 });
    expect((await B.post(`/forecast/periods/${q}/remind`)).body.data.reminded).toBe(1);
    expect((await B.post(`/forecast/periods/${q}/remind`)).body.data.reminded).toBe(0);
    expect((await B.get('/notifications')).body.data.filter((n: { type: string }) => n.type === 'forecast.lock_reminder')).toHaveLength(1);
    // The other tenant's reps heard nothing.
    expect((await A.get('/notifications')).body.data.filter((n: { data: { periodId?: string } }) => n.data?.periodId === q)).toHaveLength(0);
    await B.put(`/forecast/periods/${q}/lock`, { lockAt: '2000-01-01T00:00:00Z' });
    expect((await B.post(`/forecast/periods/${q}/remind`)).status).toBe(400);
  });
});
