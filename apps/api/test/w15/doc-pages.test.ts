/* eslint-disable @typescript-eslint/no-explicit-any -- tests read untyped JSON response bodies */
import type { NestExpressApplication } from '@nestjs/platform-express';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DbService } from '../../src/core/db/db.service';
import { systemContext } from '../../src/core/request-context/request-context';
import { api, signup, startApp, type TestTenant } from '../helpers/app';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

let app: NestExpressApplication;
let db: DbService;
let t: TestTenant;
let A: ReturnType<typeof api>;
const q = <T>(fn: (tx: Parameters<Parameters<DbService['withTenantTx']>[1]>[0]) => Promise<T>) => db.withTenantTx(systemContext(t.tenantId), fn);

beforeAll(async () => {
  app = await startApp();
  db = app.get(DbService);
  t = await signup(app, 'Doc Pages Co');
  A = api(app, t.token, t.slug);
});
afterAll(async () => { await app.close(); });

const ticket = async () => {
  const r = await A.post('/tickets', { subject: 'How do I reset my PIN?', requesterEmail: 'x@example.com' });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body.data as Record<string, any>;
};
const article = async (title: string, slug: string) => {
  const a = (await A.post('/knowledge/articles', { title, body: 'Steps', visibility: 'public', slug })).body.data;
  await q((tx) => tx.execute(sql`update knowledge_article set status = 'published' where id = ${a.id}`));
  return a as Record<string, any>;
};

describe('auto-link articles from ticket replies', () => {
  it('links an article named by a help-centre or workspace link, once, for public replies only', async () => {
    const tk = await ticket();
    const bySlug = await article('Reset your PIN', 'reset-your-pin');
    const byId = await article('Port in guide', 'port-in-guide');

    await A.post(`/tickets/${tk.id}/reply`, { body: 'Please try this: https://x.test/portal/acme/help-centre/help/reset-your-pin then tell us.', sendEmail: false });
    expect((await A.get(`/tickets/${tk.id}/articles`)).body.data).toEqual([bySlug.id]);

    // The same link again, plus one by record id: still one row per article.
    await A.post(`/tickets/${tk.id}/reply`, { body: `Again https://x.test/portal/acme/help-centre/help/reset-your-pin and https://x.test/acme/knowledge?article=${byId.id}`, sendEmail: false });
    expect(((await A.get(`/tickets/${tk.id}/articles`)).body.data as string[]).sort()).toEqual([bySlug.id, byId.id].sort());

    // Internal notes never link, and an unknown slug links nothing.
    const other = await ticket();
    await A.post(`/tickets/${other.id}/reply`, { body: 'https://x.test/portal/acme/help-centre/help/reset-your-pin', kind: 'internal' });
    await A.post(`/tickets/${other.id}/reply`, { body: 'https://x.test/portal/acme/help-centre/help/not-an-article', sendEmail: false });
    expect((await A.get(`/tickets/${other.id}/articles`)).body.data).toEqual([]);

    const tickets = (await A.get(`/knowledge/articles/${bySlug.id}/tickets`)).body.data as any[];
    expect(tickets.map((x) => x.id)).toEqual([tk.id]);
  });
});

describe('invoice and quote page read models', () => {
  it('summarises invoices, logs a reminder and reports it on the detail', async () => {
    const company = (await A.post('/records/company', { name: 'Chisco Transport' })).body.data;
    const created = await A.post('/invoices', { companyId: company.id, dueDate: '2020-01-31', lines: [{ description: 'Dispatch hotline', quantity: 1, unitPriceMinor: '776744200' }] });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const inv = created.body.data;
    expect((await A.post(`/invoices/${inv.id}/issue`)).status).toBe(200);

    const before = (await A.get('/invoices/overview')).body.data;
    expect(before.tabs).toMatchObject({ all: 1, overdue: 1 });
    expect(before.rows[0]).toMatchObject({ display: 'OVERDUE', customer: 'Chisco Transport', latest: { kind: 'sent' } });
    expect(before.stats.overdue.count).toBe(1);

    expect((await A.post(`/invoices/${inv.id}/reminders`, { channel: 'sms' })).status).toBe(400);
    expect((await A.post(`/invoices/${inv.id}/reminders`, { channel: 'whatsapp' })).status).toBe(200);
    const detail = (await A.get(`/invoices/${inv.id}/detail`)).body.data;
    expect(detail.reminders).toHaveLength(1);
    expect(detail.reminders[0].channel).toBe('whatsapp');
    expect(detail.company.name).toBe('Chisco Transport');
    expect((await A.get('/invoices/overview')).body.data.rows[0].latest.kind).toBe('reminded');
  });

  it('reports quote views from the public link and lets an accepted quote be duplicated as v2', async () => {
    const quote = (await A.post('/records/quote', { name: 'Seats' })).body.data;
    const product = (await A.post('/records/product', { name: 'Seat', sku: 'SEAT', kind: 'SERVICE', listPrice: { amountMinor: '100000', currencyCode: 'NGN' } })).body.data;
    await A.put(`/quotes/${quote.id}/lines`, { lines: [{ productId: product.id, quantity: 2, unitPriceMinor: '100000' }] });
    expect((await A.post(`/quotes/${quote.id}/submit`)).status).toBe(200);
    const sent = (await A.post(`/quotes/${quote.id}/send`)).body.data;

    const none = (await A.get(`/quotes/${quote.id}/detail`)).body.data;
    expect(none.views.count).toBe(0);
    expect(none.sent.at).toBeTruthy();

    const view = await request(app.getHttpServer()).get(`/api/v1${sent.publicPath}`);
    expect(view.status).toBe(200);
    await request(app.getHttpServer()).get(`/api/v1${sent.publicPath}`); // a refresh inside five minutes is not a second view
    const seen = (await A.get(`/quotes/${quote.id}/detail`)).body.data;
    expect(seen.views.count).toBe(1);
    expect((await A.get('/quotes/overview')).body.data.rows[0]).toMatchObject({ status: 'VIEWED', views: { n: 1 } });

    expect((await request(app.getHttpServer()).post(`/api/v1${sent.publicPath}/accept`).send({})).status).toBe(200);
    const v2 = await A.post(`/quotes/${quote.id}/revise`);
    expect(v2.status, JSON.stringify(v2.body)).toBe(201);
    expect(v2.body.data.version).toBe(2);
    expect((await A.get(`/records/quote/${quote.id}`)).body.data.status).toBe('ACCEPTED');
  });
});
