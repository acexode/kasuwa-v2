import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PASSWORD, api, signup, startApp, type TestTenant } from '../helpers/app';

let app: NestExpressApplication;
let t: TestTenant;
let A: ReturnType<typeof api>;

beforeAll(async () => {
  app = await startApp();
  t = await signup(app, 'W24A Org');
  A = api(app, t.token, t.slug);
});
afterAll(async () => { await app?.close(); });

const auditTypes = async (type: string) => ((await A.get(`/audit/events?type=${type}&limit=20`)).body.data as { type: string; payload: Record<string, unknown> }[]);

describe('permission sets and record access', () => {
  it('lists object grants and member counts with each set', async () => {
    const objects = (await A.get('/metadata/objects')).body.data as { id: string; apiName: string }[];
    const invoice = objects.find((o) => o.apiName === 'invoice')!;
    const made = await A.post('/permission-sets', { label: 'Finance approvers', flags: ['EXPORT_CSV'], canReadAll: true });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const id = made.body.data.id as string;
    expect((await A.put(`/permission-sets/${id}/object-permissions`, [{ objectId: invoice.id, canRead: true, canCreate: null, canUpdate: true, canSoftDelete: null, canDestroy: null }])).status).toBe(204);
    expect((await A.put(`/permission-sets/${id}/members/${t.memberId}`)).status).toBe(204);
    const list = (await A.get('/permission-sets')).body.data as { id: string; memberCount: number; objectPermissions: { objectId: string; canRead: boolean | null; canUpdate: boolean | null }[] }[];
    const mine = list.find((s) => s.id === id)!;
    expect(mine.memberCount).toBe(1);
    expect(mine.objectPermissions).toEqual([{ objectId: invoice.id, canRead: true, canCreate: null, canUpdate: true, canSoftDelete: null, canDestroy: null }]);
  });

  it('lists objects with their privacy flag and follows the toggle', async () => {
    const before = (await A.get('/access/objects')).body.data as { id: string; apiName: string; labelPlural: string; isPrivate: boolean }[];
    const quote = before.find((o) => o.apiName === 'quote')!;
    expect(quote.isPrivate).toBe(false);
    expect((await A.put(`/access/objects/${quote.id}/private`, { private: true })).status).toBe(204);
    const after = (await A.get('/access/objects')).body.data as { id: string; isPrivate: boolean }[];
    expect(after.find((o) => o.id === quote.id)!.isPrivate).toBe(true);
  });

  it('needs the ROLES flag', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/access/objects');
    expect(res.status).toBe(401);
  });
});

describe('currency', () => {
  it('reports when the rates were last synced', async () => {
    expect((await A.get('/fx/settings')).body.data.lastSyncedAt).toBeNull();
    const sync = await A.post('/fx/sync', { date: '2026-12-09', base: 'USD', quotes: ['NGN'] });
    expect(sync.status).toBe(200);
    expect(sync.body.data.upserted).toBe(1);
    const s = (await A.get('/fx/settings')).body.data;
    expect(s.provider).toBe('stub');
    expect(Date.now() - Date.parse(s.lastSyncedAt)).toBeLessThan(60_000);
  });
});

describe('usage admin', () => {
  it('reads the saved rates', async () => {
    const r = (await A.get('/usage/rates')).body.data;
    expect(r.currency).toBe('NGN');
    expect(r.creditPriceMinor).toBe(100);
    expect(r.rateTable.ai_tokens).toBeGreaterThan(0);
  });

  it('a grant needs a reason, changes the balance and is audited', async () => {
    const before = (await A.get('/usage/balance')).body.data.balance as number;
    expect((await A.post('/usage/grants', { kind: 'compensation', amount: 250 })).status).toBe(400);
    expect((await A.post('/usage/grants', { kind: 'compensation', amount: 250, reason: 'ok' })).status).toBe(400);
    const g = await A.post('/usage/grants', { kind: 'compensation', amount: 250, reason: 'Outage on 3 December' });
    expect(g.status, JSON.stringify(g.body)).toBe(201);
    expect((await A.get('/usage/balance')).body.data.balance).toBe(before + 250);
    const ev = (await auditTypes('admin.credits_granted'))[0]!;
    expect(ev.payload).toMatchObject({ kind: 'compensation', amount: 250, reason: 'Outage on 3 December' });
  });

  it('an override needs a reason and is audited', async () => {
    const limit = await A.put('/usage/limits', { kind: 'quota', metric: 'ai_tokens', subjectType: 'tenant', windowUnit: 'month', maxValue: 1000 });
    expect(limit.status, JSON.stringify(limit.body)).toBeLessThan(300);
    const id = limit.body.data.id as string;
    const expiresAt = new Date(Date.now() + 7 * 86_400_000).toISOString();
    expect((await A.post(`/usage/limits/${id}/override`, { maxValue: 5000, expiresAt })).status).toBe(400);
    expect((await A.post(`/usage/limits/${id}/override`, { maxValue: 5000, expiresAt, reason: 'Quarter-end campaign' })).status).toBeLessThan(300);
    expect((await auditTypes('admin.limit_overridden'))[0]!.payload).toMatchObject({ maxValue: 5000, reason: 'Quarter-end campaign' });
  });

  it('a rate change needs a reason and records before and after', async () => {
    const cur = (await A.get('/usage/rates')).body.data;
    const body = { rateTable: { ...cur.rateTable, ai_tokens: 0.004 }, currency: 'NGN', creditPriceMinor: 120, rolloverCap: null };
    expect((await A.put('/usage/rates', body)).status).toBe(400);
    expect((await A.put('/usage/rates', { ...body, reason: 'Provider price went up' })).status).toBe(200);
    expect((await A.get('/usage/rates')).body.data).toMatchObject({ creditPriceMinor: 120 });
    const ev = (await auditTypes('admin.credit_rates_changed'))[0]!;
    expect(ev.payload).toMatchObject({ reason: 'Provider price went up' });
    expect((ev.payload.before as { creditPriceMinor: number }).creditPriceMinor).toBe(100);
    expect((ev.payload.after as { creditPriceMinor: number }).creditPriceMinor).toBe(120);
  });
});

describe('locked sign-ins', () => {
  it('lists the workspace members who are locked out and unlocks them with an audit entry', async () => {
    expect((await A.get('/security/login-attempts?locked=true')).body.data).toEqual([]);
    for (let i = 0; i < 10; i++) await request(app.getHttpServer()).post('/api/v1/auth/login').send({ email: t.email, password: `wrong-${i}` });
    expect((await request(app.getHttpServer()).post('/api/v1/auth/login').send({ email: t.email, password: PASSWORD })).status).toBe(429);
    const locked = (await A.get('/security/login-attempts?locked=true')).body.data as { email: string; name: string | null; failedAttempts: number; lockedUntil: string }[];
    expect(locked).toHaveLength(1);
    expect(locked[0]).toMatchObject({ email: t.email.toLowerCase(), name: 'Test User' });
    expect(locked[0]!.failedAttempts).toBeGreaterThanOrEqual(10);
    expect(Date.parse(locked[0]!.lockedUntil)).toBeGreaterThan(Date.now());
    expect((await A.post('/security/login-attempts/unlock', { email: t.email })).status).toBe(204);
    expect((await A.get('/security/login-attempts?locked=true')).body.data).toEqual([]);
    expect((await auditTypes('auth.sign_in_unlocked'))[0]!.payload).toMatchObject({ email: t.email.toLowerCase() });
  }, 60_000);

  it('does not show another workspace\'s locked users', async () => {
    const other = await signup(app, 'Other Org');
    for (let i = 0; i < 10; i++) await request(app.getHttpServer()).post('/api/v1/auth/login').send({ email: other.email, password: `wrong-${i}` });
    expect((await A.get('/security/login-attempts?locked=true')).body.data).toEqual([]);
    expect((await api(app, other.token, other.slug).get('/security/login-attempts?locked=true')).body.data).toHaveLength(1);
  }, 60_000);
});

describe('billing documents', () => {
  it('lists the payment links of an invoice and names the customers in the ageing report', async () => {
    const company = await A.post('/records/company', { name: 'Dangote Cement' });
    expect(company.status, JSON.stringify(company.body)).toBe(201);
    const inv = (await A.post('/invoices', { companyId: company.body.data.id, dueDate: '2020-01-31', lines: [{ description: 'Cement', quantity: 1, unitPriceMinor: '100000' }] })).body.data;
    expect((await A.post(`/invoices/${inv.id}/issue`)).status).toBe(200);
    const link = await A.post('/payment-links', { invoiceId: inv.id, amountMinor: '50000' });
    expect(link.status, JSON.stringify(link.body)).toBe(201);
    const list = (await A.get(`/payment-links?invoiceId=${inv.id}`)).body.data as { id: string; status: string; reference: string; amount: { amountMinor: string } }[];
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: link.body.data.id, status: 'ACTIVE', amount: { amountMinor: '50000' } });
    expect((await A.post(`/payment-links/${link.body.data.id}/cancel`)).status).toBe(200);
    expect(((await A.get(`/payment-links?invoiceId=${inv.id}`)).body.data as { status: string }[])[0]!.status).toBe('CANCELLED');
    expect((await A.get('/payment-links')).status).toBe(400);

    const ageing = (await A.get('/invoices/ageing?asOf=2026-12-09')).body.data;
    expect(Object.values(ageing.companyNames)).toContain('Dangote Cement');
  });
});
