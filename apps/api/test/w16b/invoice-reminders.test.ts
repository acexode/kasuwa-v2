import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { InvoiceRemindersService } from '../../src/modules/billing-docs/invoice-reminders.service';
import { api, startApp, signup, type TestTenant } from '../helpers/app';

let app: NestExpressApplication;
let t: TestTenant;
let A: ReturnType<typeof api>;
let contactId: string;
let companyId: string;

const lines = [{ description: 'Hotline', quantity: 1, unitPriceMinor: '100000' }];
const noon = (day: string) => new Date(`${day}T10:00:00Z`);
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const today = new Date().toISOString().slice(0, 10);

beforeAll(async () => {
  app = await startApp();
  t = await signup(app);
  A = api(app, t.token, t.slug);
  companyId = (await A.post('/records/company', { name: 'Chisco Transport' })).body.data.id;
  contactId = (await A.post('/records/person', { name: { firstName: 'Tope', lastName: 'Adewale' }, emails: { primaryEmail: 'tope@chisco.test' }, companyId })).body.data.id;
  // Email steps keep the tests independent of any WhatsApp account.
  const s = await A.put('/commerce/settings', { invoiceReminders: { enabled: true, sendHour: 9, steps: [{ id: 'due', offsetDays: 0, channel: 'email' }, { id: 'late-7', offsetDays: 7, channel: 'email' }] } });
  expect(s.status).toBe(200);
});
afterAll(async () => {
  await app.close();
});

const issued = async (body: object = {}) => {
  const inv = (await A.post('/invoices', { companyId, contactId, lines, ...body })).body.data;
  await A.post(`/invoices/${inv.id}/issue`);
  const rec = (await A.get(`/records/invoice/${inv.id}`)).body.data as { id: string; dueDate: string; paymentTerms: string | null; poNumber: string | null };
  const publicToken = ((await A.get(`/invoices/${inv.id}/detail`)).body.data.publicPath as string).replace('/i/', '');
  return { ...rec, publicToken };
};

describe('PO number and payment terms', () => {
  it('stores them and derives the due date from the terms at issue', async () => {
    const inv = await issued({ poNumber: 'CT-PO-118', paymentTerms: 'NET_30' });
    expect(inv).toMatchObject({ poNumber: 'CT-PO-118', paymentTerms: 'NET_30' });
    expect(inv.dueDate).toBe(addDays(today, 30));
    const custom = await issued({ paymentTerms: 'CUSTOM', paymentTermsDays: 45 });
    expect(custom.dueDate).toBe(addDays(today, 45));
    const receipt = await issued({ paymentTerms: 'DUE_ON_RECEIPT' });
    expect(receipt.dueDate).toBe(today);
  });

  it('an explicit due date wins, and bad terms are refused', async () => {
    expect((await issued({ paymentTerms: 'NET_30', dueDate: '2030-01-31' })).dueDate).toBe('2030-01-31');
    expect((await A.post('/invoices', { companyId, lines, paymentTerms: 'NET_99' })).status).toBe(400);
  });

  it('puts them on the quote detail', async () => {
    const q = await A.post('/records/quote', { name: 'Terms quote', companyId, poNumber: 'DCP-4471', paymentTerms: 'NET_60' });
    expect(q.status).toBe(201);
    const d = await A.get(`/quotes/${q.body.data.id}/detail`);
    expect(d.body.data).toMatchObject({ poNumber: 'DCP-4471', paymentTerms: { code: 'NET_60', days: 60 } });
  });

  it('shows on the invoice detail and the PDF', async () => {
    const inv = await issued({ poNumber: 'PO-7', paymentTerms: 'NET_14' });
    const d = await A.get(`/invoices/${inv.id}/detail`);
    expect(d.body.data).toMatchObject({ poNumber: 'PO-7', paymentTerms: { code: 'NET_14', days: 14 } });
    expect((await A.get(`/invoices/${inv.id}/pdf`)).status).toBe(200);
  });
});

describe('public invoice page', () => {
  it('shows the invoice by token, records views (throttled) and rejects bad tokens', async () => {
    const inv = await issued({ poNumber: 'PO-9', paymentTerms: 'NET_7' });
    const r = await request(app.getHttpServer()).get(`/api/v1/public/invoices/${inv.publicToken}?v=w`);
    expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({ poNumber: 'PO-9', paymentTermsLabel: 'Net 7', status: 'ISSUED', canPay: true, billTo: 'Chisco Transport' });
    await request(app.getHttpServer()).get(`/api/v1/public/invoices/${inv.publicToken}`);
    const d = (await A.get(`/invoices/${inv.id}/detail`)).body.data;
    expect(d.views).toMatchObject({ count: 1, lastVia: 'whatsapp' });
    expect((await request(app.getHttpServer()).get('/api/v1/public/invoices/not-a-real-token-not-a-real-token')).status).toBe(404);
    expect((await request(app.getHttpServer()).get('/api/v1/public/invoices/x')).status).toBe(404);
  });

  it('gives a pay link for an open invoice and refuses once it is paid', async () => {
    const inv = await issued();
    const pay = await request(app.getHttpServer()).post(`/api/v1/public/invoices/${inv.publicToken}/pay`);
    expect(pay.status).toBe(200);
    expect(pay.body.data.url).toBeTruthy();
    const again = await request(app.getHttpServer()).post(`/api/v1/public/invoices/${inv.publicToken}/pay`);
    expect(again.body.data.url).toBe(pay.body.data.url);
    await A.post(`/invoices/${inv.id}/payments`, { amountMinor: '107500' });
    expect((await request(app.getHttpServer()).post(`/api/v1/public/invoices/${inv.publicToken}/pay`)).status).toBe(422);
  });
});

describe('automatic reminders', () => {
  it('sends on the due date, once, marks it opened from the link, and stops when paid', async () => {
    const svc = app.get(InvoiceRemindersService);
    const inv = await issued({ paymentTerms: 'NET_14' });
    const own = async () => (await A.get(`/invoices/${inv.id}/detail`)).body.data.reminders.length as number;
    await svc.runTenant(t.tenantId, noon(addDays(inv.dueDate, -1)));
    expect(await own()).toBe(0);
    await svc.runTenant(t.tenantId, noon(inv.dueDate));
    expect(await own()).toBe(1);
    expect(await svc.runTenant(t.tenantId, noon(inv.dueDate))).toBe(0);
    expect(await own()).toBe(1);

    let d = (await A.get(`/invoices/${inv.id}/detail`)).body.data;
    expect(d.reminders[0]).toMatchObject({ auto: true, channel: 'email', kind: 'on', state: 'sent' });
    expect(d.autoReminders.next).toMatchObject({ kind: 'late', days: 7, channel: 'email' });

    const rid = (await A.post('/records/timelineActivity/query', { filter: { targetId: { eq: inv.id }, name: { eq: 'invoice.reminder-sent' } } })).body.data[0].properties.reminderId;
    await request(app.getHttpServer()).get(`/api/v1/public/invoices/${inv.publicToken}?r=${rid}&v=e`);
    d = (await A.get(`/invoices/${inv.id}/detail`)).body.data;
    expect(d.reminders[0].state).toBe('opened');

    await A.post(`/invoices/${inv.id}/payments`, { amountMinor: '107500' });
    await svc.runTenant(t.tenantId, noon(addDays(inv.dueDate, 7)));
    expect(await own()).toBe(1);
    expect((await A.get(`/invoices/${inv.id}/detail`)).body.data.autoReminders.next).toBeNull();
  });

  it('stops for a voided invoice and respects the per-invoice toggle', async () => {
    const svc = app.get(InvoiceRemindersService);
    const voided = await issued({ paymentTerms: 'NET_7' });
    await A.post(`/invoices/${voided.id}/void`);
    await svc.runTenant(t.tenantId, noon(voided.dueDate));
    expect((await A.get(`/invoices/${voided.id}/detail`)).body.data.reminders).toHaveLength(0);

    const off = await issued({ paymentTerms: 'NET_7' });
    expect((await A.post(`/invoices/${off.id}/auto-reminders`, { enabled: false })).status).toBe(200);
    await svc.runTenant(t.tenantId, noon(off.dueDate));
    expect((await A.get(`/invoices/${off.id}/detail`)).body.data.reminders).toHaveLength(0);
    expect((await A.get(`/invoices/${off.id}/detail`)).body.data.autoReminders).toMatchObject({ enabled: false, next: null });
  });

  it('sends the invoice itself by email and shows it as sent', async () => {
    const inv = await issued({ paymentTerms: 'NET_14' });
    const r = await A.post(`/invoices/${inv.id}/send`, { channels: ['email'] });
    expect(r.status).toBe(200);
    expect(r.body.data.sent).toEqual(['email']);
    expect((await A.get(`/invoices/${inv.id}/detail`)).body.data.sentVia).toEqual(['email']);
  });

  it('records a failed WhatsApp attempt once, instead of retrying, when no number can be messaged', async () => {
    const svc = app.get(InvoiceRemindersService);
    await A.put('/commerce/settings', { invoiceReminders: { enabled: true, sendHour: 9, steps: [{ id: 'wa', offsetDays: 0, channel: 'whatsapp' }] } });
    const inv = await issued({ paymentTerms: 'NET_7' });
    await svc.runTenant(t.tenantId, noon(inv.dueDate));
    await svc.runTenant(t.tenantId, noon(inv.dueDate));
    const d = (await A.get(`/invoices/${inv.id}/detail`)).body.data;
    expect(d.reminders).toHaveLength(1);
    expect(d.reminders[0]).toMatchObject({ channel: 'whatsapp', state: 'failed' });
  });
});

describe('send on issue (W16-C)', () => {
  const issue = async () => {
    const inv = (await A.post('/invoices', { companyId, contactId, lines })).body.data;
    const r = await A.post(`/invoices/${inv.id}/issue`);
    return { id: inv.id as string, body: r.body };
  };

  it('is off by default, and sends through the chosen channels when on', async () => {
    expect((await A.get('/commerce/settings')).body.data.autoSendInvoices).toEqual({ enabled: false, channels: ['whatsapp', 'email'] });
    const off = await issue();
    expect(off.body.autoSend).toBeNull();
    expect((await A.get(`/invoices/${off.id}/detail`)).body.data.sentVia ?? []).toEqual([]);

    expect((await A.put('/commerce/settings', { autoSendInvoices: { enabled: true, channels: ['email'] } })).status).toBe(200);
    const on = await issue();
    expect(on.body.autoSend).toEqual({ sent: ['email'], failed: [] });
    expect((await A.get(`/invoices/${on.id}/detail`)).body.data.sentVia).toEqual(['email']);
    expect((await A.put('/commerce/settings', { autoSendInvoices: { enabled: true, channels: [] } })).status).toBe(400);
  });

  it('reports a delivery problem without undoing the issue', async () => {
    await A.put('/commerce/settings', { autoSendInvoices: { enabled: true, channels: ['whatsapp'] } });
    const r = await issue();
    expect(r.body.data.status).toBe('ISSUED');
    expect(r.body.autoSend.sent).toEqual([]);
    expect(r.body.autoSend.failed[0].channel).toBe('whatsapp');
    await A.put('/commerce/settings', { autoSendInvoices: { enabled: false, channels: ['email'] } });
  });
});
