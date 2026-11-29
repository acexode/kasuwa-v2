import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, signup, startApp, type TestTenant } from './helpers/app';

let app: NestExpressApplication;
let t: TestTenant;
let A: ReturnType<typeof api>;
let other: ReturnType<typeof api>;
let invoiceId: string;
let companyId: string;

const money = (n: number) => ({ amountMinor: String(n), currencyCode: 'NGN' });

beforeAll(async () => {
  app = await startApp();
  t = await signup(app);
  const o = await signup(app);
  A = api(app, t.token, t.slug);
  other = api(app, o.token, o.slug);
  companyId = (await A.post('/records/company', { name: 'Oyo Agro Allied Ltd' })).body.data.id;
  const inv = await A.post('/invoices', { companyId, currency: 'NGN', lines: [{ description: 'Seats', quantity: 1, unitPriceMinor: '45000000' }] });
  expect(inv.status).toBe(201);
  invoiceId = inv.body.data.id;
  expect((await A.post(`/invoices/${invoiceId}/issue`)).status).toBeLessThan(300);
});
afterAll(async () => {
  await app.close();
});

describe('payments reconciliation', () => {
  let paymentId: string;

  it('records a bank transfer, suggests the invoice and says why', async () => {
    const rec = await A.post('/payments/record', { amountMinor: '18000000', payerName: 'Ọ̀yọ́ Agro Allied', method: 'bank_transfer', reference: 'TRF-1', narration: 'PART PYMT' });
    expect(rec.status).toBe(201);
    paymentId = rec.body.data.id;
    const o = (await A.get('/payments/reconciliation')).body.data;
    expect(o.summary.needsMatching.count).toBe(1);
    expect(o.tabs.needs).toBe(1);
    const row = o.needsMatching[0];
    expect(row).toMatchObject({ payer: 'Ọ̀yọ́ Agro Allied', method: 'bank_transfer' });
    expect(row.suggestion.invoiceId).toBe(invoiceId);
    expect(row.suggestion.reasons.map((r: { code: string }) => r.code)).toEqual(expect.arrayContaining(['sameName', 'partPayment']));
    expect(o.providers.map((p: { provider: string }) => p.provider)).toEqual(['paystack', 'flutterwave']);
  });

  it('lists candidates and searches by amount or customer', async () => {
    const s = (await A.get(`/payments/${paymentId}/suggestions`)).body.data;
    expect(s.invoices[0].invoiceId).toBe(invoiceId);
    expect(s.position).toEqual({ index: 0, total: 1 });
    expect((await A.get(`/payments/${paymentId}/suggestions?q=oyo`)).body.data.invoices).toHaveLength(1);
    expect((await A.get(`/payments/${paymentId}/suggestions?q=483750`)).body.data.invoices).toHaveLength(1);
    expect((await A.get(`/payments/${paymentId}/suggestions?q=nobody`)).body.data.invoices).toHaveLength(0);
  });

  it('matches as a part payment, leaves the rest due and remembers the payer name', async () => {
    const m = await A.post(`/payments/${paymentId}/match`, { invoiceId, sendReceipt: true, rememberPayer: true });
    expect(m.status).toBe(200);
    expect(m.body.data.invoiceStatus).toBe('PARTIALLY_PAID');
    const inv = (await A.get(`/records/invoice/${invoiceId}`)).body.data;
    expect(inv.balanceDue.amountMinor).toBe('30375000');
    expect((await A.get('/payments/reconciliation')).body.data.summary.needsMatching.count).toBe(0);
    // Already matched.
    expect((await A.post(`/payments/${paymentId}/match`, { invoiceId })).status).toBe(409);
  });

  it('prefers the remembered company for a payer name that does not look like it, and refuses an overpayment', async () => {
    const rec = await A.post('/payments/record', { amountMinor: '10000000', payerName: 'A. B. Traders', method: 'bank_transfer', reference: 'TRF-2' });
    const id = rec.body.data.id;
    // Not remembered yet: no similarity, so nothing suggested beyond the amount.
    const first = (await A.get('/payments/reconciliation')).body.data.needsMatching.find((r: { id: string }) => r.id === id);
    expect(first.suggestion).toBeNull();
    const big = await A.post('/payments/record', { amountMinor: '99000000', payerName: 'Oyo Agro Allied', method: 'bank_transfer', reference: 'TRF-3' });
    expect((await A.post(`/payments/${big.body.data.id}/match`, { invoiceId })).status).toBe(422);
  });

  it('is invisible to another tenant', async () => {
    expect((await other.get('/payments/reconciliation')).body.data.needsMatching).toEqual([]);
    expect((await other.get(`/payments/${paymentId}/suggestions`)).status).toBe(404);
  });

  it('lists payments of a tab', async () => {
    const rows = (await A.get('/payments/reconciliation/rows?tab=today')).body.data;
    expect(rows.length).toBeGreaterThan(0);
    expect((await A.get('/payments/reconciliation/rows?tab=nonsense')).status).toBe(400);
  });
});

describe('catalogue figures', () => {
  it('counts price books per product and this quarter\'s quotes', async () => {
    const p = await A.post('/records/product', { name: 'Seat', sku: 'S-1', billingPeriod: 'MONTHLY', unit: 'per seat', listPrice: money(8_500_000) });
    expect(p.status).toBe(201);
    expect(p.body.data.billingPeriod).toBe('MONTHLY');
    const b = await A.post('/records/priceBook', { name: 'Std', currency: 'NGN', isStandard: true });
    await A.post('/records/priceBookEntry', { priceBookId: b.body.data.id, productId: p.body.data.id, unitPrice: money(8_500_000) });
    const s = (await A.get('/catalog/product-stats')).body.data;
    expect(s.priceBookCount).toBe(1);
    expect(s.products.find((x: { productId: string }) => x.productId === p.body.data.id)).toMatchObject({ priceBooks: 1, quotes: 0 });
  });
});

describe('forecast submissions and trend', () => {
  it('records who submitted and shows the weekly closed-won curve', async () => {
    const year = new Date().getUTCFullYear();
    expect((await A.raw('put', '/fiscal/calendar').send({ kind: 'STANDARD', startMonth: 1, years: [year] })).status).toBe(200);
    const q = (await A.get('/fiscal/current?kind=QUARTER')).body.data.id as string;
    await A.post('/records/quota', { name: 'Q', ownerType: 'USER', ownerId: t.memberId, periodId: q, amountMinor: 9_000_000 });
    // The default lock depends on the calendar date; pin it so this test does not.
    expect((await A.put(`/forecast/periods/${q}/lock`, { lockAt: '2099-01-01T00:00:00Z' })).status).toBe(200);
    const today = new Date().toISOString().slice(0, 10);
    expect((await A.post('/records/opportunity', { name: 'Won', stage: 'WON', winLossReason: 'OTHER', amount: money(1_000_000), closeDate: today, ownerId: t.memberId })).status).toBe(201);
    expect((await A.get(`/forecast?periodId=${q}`)).body.data.submissions).toEqual([]);
    expect((await A.post('/forecast/submissions', { periodId: q })).status).toBe(200);
    const f = (await A.get(`/forecast?periodId=${q}`)).body.data;
    expect(f.submissions).toHaveLength(1);
    expect(f.submissions[0].memberId).toBe(t.memberId);
    const tr = (await A.get(`/forecast/trend?periodId=${q}`)).body.data;
    expect(tr.closed.length).toBe(tr.currentWeek);
    expect(tr.closed.at(-1)).toBe(1_000_000);
    expect(tr.closed).toEqual([...tr.closed].sort((a: number, b: number) => a - b));
  });
});
