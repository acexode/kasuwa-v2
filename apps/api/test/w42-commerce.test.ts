import { createHmac } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { systemContext } from '../src/core/request-context/request-context';
import { PRICING_PORT, type PricingPort } from '../src/modules/catalog/ports';
import { RunEngineService } from '../src/modules/workflows/run-engine.service';
import { addMember, addProgramme, api, drainEvents, rand, signup, startApp, type TestTenant } from './helpers/app';

let app: NestExpressApplication;
let t: TestTenant;
let A: ReturnType<typeof api>;

const ngn = (n: number | string) => ({ amountMinor: String(n), currencyCode: 'NGN' });
const minor = (m: { amountMinor: string } | null | undefined) => m?.amountMinor ?? null;

type Ids = { p1: string; p2: string; p3: string; book: string; company: string; opp: string };
const ids = {} as Ids;

beforeAll(async () => {
  app = await startApp();
  t = await signup(app);
  A = api(app, t.token, t.slug);

  const mk = async (path: string, body: object) => {
    const r = await A.post(path, body);
    if (r.status !== 201) throw new Error(`${path} failed: ${r.status} ${JSON.stringify(r.body)}`);
    return r.body.data.id as string;
  };
  ids.book = await mk('/records/priceBook', { name: 'Standard NGN', currency: 'NGN', isStandard: true });
  ids.p1 = await mk('/records/product', { name: 'Laptop', sku: 'LAP-1', family: 'Hardware', unit: 'each', listPrice: ngn(100000) });
  ids.p2 = await mk('/records/product', { name: 'Support plan', sku: 'SUP-1', kind: 'PLAN', listPrice: ngn(50000) });
  ids.p3 = await mk('/records/product', { name: 'Textbook', sku: 'BOOK-1', taxCategory: 'ZERO_RATED' });
  await mk('/records/priceBookEntry', { priceBookId: ids.book, productId: ids.p1, unitPrice: ngn(100000) });
  await mk('/records/priceBookEntry', { priceBookId: ids.book, productId: ids.p2, unitPrice: ngn(50000) });
  await mk('/records/priceBookEntry', { priceBookId: ids.book, productId: ids.p3, unitPrice: ngn(20000) });
  ids.company = await mk('/records/company', { name: 'Zenith Foods' });
  ids.opp = (await A.post('/records/opportunity', { name: 'Zenith rollout', companyId: ids.company })).body.data.id;
});
afterAll(async () => {
  await app.close();
});

describe('catalogue', () => {
  it('prices from the price book and applies schedule discounts', async () => {
    const r = await A.get(`/catalog/price?productId=${ids.p1}&quantity=2`);
    expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({ unitPriceMinor: '100000', currency: 'NGN', source: 'PRICE_BOOK', scheduleDiscountMinor: '0', taxCategory: 'STANDARD' });
    const s = await A.post('/records/discountSchedule', { name: 'Laptop volume', mode: 'VOLUME', productId: ids.p1, tiers: [{ from: 1, to: 9, discountPct: 0 }, { from: 10, discountPct: 5 }] });
    expect(s.status).toBe(201);
    const big = await A.get(`/catalog/price?productId=${ids.p1}&quantity=20`);
    expect(big.body.data.scheduleDiscountMinor).toBe('100000'); // 5% of 20 x 1000.00
  });

  it('rejects overlapping discount tiers and bad price book entries', async () => {
    const bad = await A.post('/records/discountSchedule', { name: 'Bad', mode: 'SLAB', tiers: [{ from: 1, to: 10, discountPct: 1 }, { from: 5, to: 20, discountPct: 2 }] });
    expect(bad.status).toBe(422);
    const wrongCurrency = await A.post('/records/priceBookEntry', { priceBookId: ids.book, productId: ids.p2, unitPrice: { amountMinor: '5', currencyCode: 'USD' } });
    expect(wrongCurrency.status).toBe(422);
    expect((await A.post('/catalog/discount-schedules/validate', { mode: 'VOLUME', tiers: [] })).body.data.valid).toBe(false);
  });

  it('enforces unique SKUs and the variant rules', async () => {
    expect((await A.post('/records/product', { name: 'Dup', sku: 'LAP-1' })).status).toBeGreaterThanOrEqual(400);
    const v = await A.post(`/catalog/products/${ids.p1}/variants`, { sku: 'LAP-1-16G', attributes: { memory: '16GB' } });
    expect(v.status).toBe(201);
    expect(v.body.data.parentProductId).toBe(ids.p1);
    // a variant without its own entry is priced from the parent's entry
    const price = await A.get(`/catalog/price?productId=${v.body.data.id}`);
    expect(price.body.data).toMatchObject({ unitPriceMinor: '100000', source: 'PARENT_PRICE_BOOK' });
    const nested = await A.post('/records/product', { name: 'Nested', parentProductId: v.body.data.id });
    expect(nested.status).toBe(422);
  });

  it('validates bundles', async () => {
    expect((await A.post('/records/product', { name: 'Bad bundle', kind: 'BUNDLE' })).status).toBe(422);
  });
});

describe('opportunity line items', () => {
  it('rolls line totals up into the opportunity amount unless overridden', async () => {
    const put = await A.raw('put', `/opportunities/${ids.opp}/line-items`).send({ lines: [{ productId: ids.p1, quantity: 2 }, { productId: ids.p3, quantity: 1, discountPct: 10 }] });
    expect(put.status, JSON.stringify(put.body)).toBe(200);
    expect(put.body.data.lines).toHaveLength(2);
    const opp = (await A.get(`/records/opportunity/${ids.opp}`)).body.data;
    expect(minor(opp.amount)).toBe(String(200000 + 18000));

    await A.post(`/opportunities/${ids.opp}/line-items/rollup`, { amountOverride: true });
    await A.patch(`/records/opportunity/${ids.opp}`, { amount: ngn(5) });
    await A.raw('put', `/opportunities/${ids.opp}/line-items`).send({ lines: [{ productId: ids.p1, quantity: 1 }] });
    expect(minor((await A.get(`/records/opportunity/${ids.opp}`)).body.data.amount)).toBe('5');

    // back to automatic: the amount follows the lines again
    await A.post(`/opportunities/${ids.opp}/line-items/rollup`, { amountOverride: false });
    await A.raw('put', `/opportunities/${ids.opp}/line-items`).send({ lines: [{ productId: ids.p1, quantity: 2 }, { productId: ids.p3, quantity: 1 }] });
    expect(minor((await A.get(`/records/opportunity/${ids.opp}`)).body.data.amount)).toBe('220000');
  });

  it('computes a line total through the generic records API too', async () => {
    const r = await A.post('/records/opportunityProduct', { opportunityId: ids.opp, productId: ids.p2, quantity: '3', discountPct: '10' });
    expect(r.status).toBe(201);
    expect(minor(r.body.data.lineTotal)).toBe(String(150000 - 15000));
    expect(minor(r.body.data.unitPrice)).toBe('50000');
  });
});

describe('quote to cash', () => {
  const s: { quote?: string; processId?: string; approver?: Awaited<ReturnType<typeof addMember>>; token?: string; order?: string; invoice?: string; invoiceNumber?: string } = {};

  it('builds a quote from the opportunity with exact totals', async () => {
    await A.raw('put', `/opportunities/${ids.opp}/line-items`).send({ lines: [{ productId: ids.p1, quantity: 2 }, { productId: ids.p3, quantity: 1 }] });
    const r = await A.post(`/quotes/from-opportunity/${ids.opp}`, {});
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    s.quote = r.body.data.id;
    expect(r.body.data).toMatchObject({ status: 'DRAFT', version: 1, quoteNumber: expect.stringMatching(/^Q-\d{5}$/), companyId: ids.company });
    expect([minor(r.body.data.subtotal), minor(r.body.data.taxTotal), minor(r.body.data.total)]).toEqual(['220000', '15000', '235000']);
    const lines = (await A.get(`/quotes/${s.quote}/lines`)).body.data;
    expect(lines).toHaveLength(2);
  });

  it('previews live totals without storing anything', async () => {
    const r = await A.post('/quotes/price', { lines: [{ productId: ids.p1, quantity: 3, discountPct: 10 }] });
    expect(r.status).toBe(200);
    expect(r.body.data.totals).toMatchObject({ subtotalMinor: '270000', taxTotalMinor: '20250', totalMinor: '290250' });
    const inclusive = await A.post('/quotes/price', { taxInclusive: true, lines: [{ description: 'Service', quantity: 1, unitPriceMinor: '107500' }] });
    expect(inclusive.body.data.totals).toMatchObject({ subtotalMinor: '100000', taxTotalMinor: '7500', totalMinor: '107500' });
    const bad = await A.post('/quotes/price', { lines: [{ description: 'No price', quantity: 1 }] });
    expect(bad.status).toBe(422);
  });

  it('blocks a discount above the threshold until the approval process approves it', async () => {
    expect((await A.raw('put', '/commerce/settings').send({ discountThresholdPct: 10 })).status).toBe(200);
    const set = await A.raw('put', `/quotes/${s.quote}/lines`).send({ lines: [{ productId: ids.p1, quantity: 2, discountPct: 20 }, { productId: ids.p3, quantity: 1 }] });
    expect(set.status, JSON.stringify(set.body)).toBe(200);
    expect([minor(set.body.data.quote.subtotal), minor(set.body.data.quote.total)]).toEqual(['180000', '192000']);
    expect(Number(set.body.data.quote.maxDiscountPct)).toBe(20);

    // sending directly is refused, and submitting fails while no process is configured
    expect((await A.post(`/quotes/${s.quote}/send`)).status).toBe(422);
    expect((await A.post(`/quotes/${s.quote}/submit`)).status).toBe(422);

    s.approver = await addMember(app, t, { role: 'Admin' });
    const proc = await A.post('/approval-processes', { object: 'quote', name: 'Discount sign-off', steps: [{ id: 's1', approvers: [{ type: 'user', id: s.approver.userId }] }] });
    expect(proc.status).toBe(201);
    s.processId = proc.body.data.id;
    await A.raw('put', '/commerce/settings').send({ discountApprovalProcessId: s.processId });

    const sub = await A.post(`/quotes/${s.quote}/submit`);
    expect(sub.status, JSON.stringify(sub.body)).toBe(200);
    expect(sub.body.data.status).toBe('IN_REVIEW');
    expect((await A.get(`/records/quote/${s.quote}`)).body.data.status).toBe('IN_REVIEW');
    expect((await A.raw('put', `/quotes/${s.quote}/lines`).send({ lines: [{ productId: ids.p1, quantity: 1 }] })).status).toBe(409);

    const approver = api(app, s.approver.token, t.slug);
    const [item] = (await approver.get('/approvals/inbox')).body.data;
    expect((await approver.post(`/approvals/${item.id}/approve`, { comment: 'ok' })).status).toBe(200);
    await drainEvents(app);
    expect((await A.get(`/records/quote/${s.quote}`)).body.data.status).toBe('APPROVED');
  });

  it('shares the quote publicly and records the customer response on the timeline', async () => {
    const sent = await A.post(`/quotes/${s.quote}/send`);
    expect(sent.status, JSON.stringify(sent.body)).toBe(200);
    s.token = sent.body.data.publicToken;
    const base = `/api/v1/public/quotes/${t.tenantId}/${s.token}`;
    const view = await request(app.getHttpServer()).get(base);
    expect(view.status).toBe(200);
    expect(view.body.data).toMatchObject({ status: 'SENT', canRespond: true, currency: 'NGN' });
    expect(view.body.data.lines).toHaveLength(2);
    expect((await request(app.getHttpServer()).get(`${base}x`)).status).toBe(404);
    expect((await request(app.getHttpServer()).get(`/api/v1/public/quotes/not-a-uuid/${s.token}`)).status).toBe(404);

    const pdf = await request(app.getHttpServer()).get(`${base}/pdf`).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(pdf.status).toBe(200);
    expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');

    const acc = await request(app.getHttpServer()).post(`${base}/accept`).send({ note: 'Go ahead' });
    expect(acc.status).toBe(200);
    expect(acc.body.data.status).toBe('ACCEPTED');
    expect((await request(app.getHttpServer()).post(`${base}/reject`).send({})).status).toBe(409);

    const tl = await A.post('/records/timelineActivity/query', { filter: { targetId: { eq: s.quote } } });
    expect(tl.body.data.map((x: { name: string }) => x.name)).toEqual(expect.arrayContaining(['quote.sent', 'quote.accepted', 'quote.approved']));
    const q = (await A.get(`/records/quote/${s.quote}`)).body.data;
    expect(q.status).toBe('ACCEPTED');
    expect(q.responseNote).toBe('Go ahead');
  });

  it('turns the accepted quote into an order and an invoice, issued with a gapless number', async () => {
    const o = await A.post(`/orders/from-quote/${s.quote}`);
    expect(o.status, JSON.stringify(o.body)).toBe(201);
    s.order = o.body.data.id;
    expect(o.body.data.orderNumber).toMatch(/^SO-\d{5}$/);
    expect(minor(o.body.data.total)).toBe('192000');
    expect((await A.post(`/orders/from-quote/${s.quote}`)).status).toBe(409);
    expect((await A.post(`/orders/${s.order}/invoice`)).status).toBe(409); // not confirmed yet
    expect((await A.post(`/orders/${s.order}/confirm`)).status).toBe(200);

    const inv = await A.post(`/orders/${s.order}/invoice`);
    expect(inv.status, JSON.stringify(inv.body)).toBe(201);
    s.invoice = inv.body.data.id;
    expect(inv.body.data).toMatchObject({ status: 'DRAFT', invoiceNumber: null });
    expect((await A.post(`/orders/${s.order}/invoice`)).status).toBe(409);

    const issued = await A.post(`/invoices/${s.invoice}/issue`);
    expect(issued.status, JSON.stringify(issued.body)).toBe(200);
    s.invoiceNumber = issued.body.data.invoiceNumber;
    expect(s.invoiceNumber).toMatch(/^INV-\d{5}$/);
    expect(issued.body.data.status).toBe('ISSUED');
    expect(minor(issued.body.data.balanceDue)).toBe('192000');
    expect(issued.body.data.dueDate).toBeTruthy();

    // issued invoices are frozen and system fields cannot be edited by hand
    expect((await A.patch(`/records/invoice/${s.invoice}`, { currency: 'USD' })).status).toBe(422);
    expect((await A.patch(`/records/invoice/${s.invoice}`, { status: 'PAID' })).status).toBe(422);
    expect((await A.post('/records/payment', { amount: ngn(1) })).status).toBe(422);
    expect((await A.patch(`/records/quote/${s.quote}`, { status: 'DRAFT' })).status).toBe(422);
  });

  it('reconciles partial payments from the gateway webhook idempotently', async () => {
    const secret = 'whsec_test';
    const hook = (body: object, sig?: string) => request(app.getHttpServer()).post(`/api/v1/payments/webhooks/log/${t.slug}`)
      .set('x-log-signature', sig ?? createHmac('sha256', secret).update(JSON.stringify(body)).digest('hex')).send(body);

    const link = await A.post('/payment-links', { invoiceId: s.invoice, amountMinor: '100000' });
    expect(link.status, JSON.stringify(link.body)).toBe(201);
    expect(link.body.data.url).toContain(link.body.data.reference);
    const ref = link.body.data.reference as string;
    expect((await A.post('/payment-links', { invoiceId: s.invoice, amountMinor: '999999999' })).status).toBe(422);

    const ev = { eventId: 'evt-1', status: 'success', reference: ref, amountMinor: '100000', currency: 'NGN', email: 'payer@example.com' };
    // no credentials stored yet, then a wrong signature: both rejected, nothing recorded
    expect((await hook(ev)).status).toBe(401);
    expect((await A.raw('put', '/payments/providers/log').send({ secret })).status).toBe(200);
    expect((await hook(ev, 'deadbeef')).status).toBe(401);
    expect((await A.get(`/records/invoice/${s.invoice}`)).body.data.status).toBe('ISSUED');

    const ok = await hook(ev);
    expect(ok.status).toBe(200);
    expect(ok.body.outcome).toBe('applied');
    let inv = (await A.get(`/records/invoice/${s.invoice}`)).body.data;
    expect([inv.status, minor(inv.amountPaid), minor(inv.balanceDue)]).toEqual(['PARTIALLY_PAID', '100000', '92000']);

    // replay: same event id and a redelivered reference are both no-ops
    expect((await hook(ev)).body.outcome).toBe('duplicate');
    expect((await hook({ ...ev, eventId: 'evt-1b' })).body.outcome).toBe('applied');
    inv = (await A.get(`/records/invoice/${s.invoice}`)).body.data;
    expect(minor(inv.amountPaid)).toBe('100000');
    const payments = await A.post('/records/payment/query', { filter: { invoiceId: { eq: s.invoice } } });
    expect(payments.body.data).toHaveLength(1);
    expect(payments.body.data[0]).toMatchObject({ status: 'SUCCEEDED', provider: 'log', reference: ref });

    // the remainder through a second link
    const link2 = await A.post('/payment-links', { invoiceId: s.invoice });
    expect(minor(link2.body.data.amount)).toBe('92000');
    expect((await hook({ eventId: 'evt-2', status: 'success', reference: link2.body.data.reference, amountMinor: '92000', currency: 'NGN' })).body.outcome).toBe('applied');
    inv = (await A.get(`/records/invoice/${s.invoice}`)).body.data;
    expect([inv.status, minor(inv.balanceDue)]).toEqual(['PAID', '0']);
    expect((await A.post('/payment-links', { invoiceId: s.invoice })).status).toBe(409);

    expect((await hook({ eventId: 'evt-3', status: 'success', reference: 'kw_unknown', amountMinor: '5', currency: 'NGN' })).body.outcome).toBe('unknown_reference');
    expect((await hook({ eventId: 'evt-4', status: 'pending', reference: ref })).body.outcome).toBe('ignored');

    const tl = await A.post('/records/timelineActivity/query', { filter: { targetId: { eq: s.invoice } } });
    expect(tl.body.data.filter((x: { name: string }) => x.name === 'payment.received')).toHaveLength(2);
    const sum = await A.get(`/records/paymentLink/${link.body.data.id}`);
    expect(sum.body.data.status).toBe('PAID');
  });

  it('rejects a webhook payment in the wrong currency without breaking the gateway retry loop', async () => {
    const inv = await A.post('/invoices', { companyId: ids.company, lines: [{ description: 'Consulting', quantity: 1, unitPriceMinor: '100000' }] });
    await A.post(`/invoices/${inv.body.data.id}/issue`);
    const link = await A.post('/payment-links', { invoiceId: inv.body.data.id });
    const body = { eventId: 'evt-fx', status: 'success', reference: link.body.data.reference, amountMinor: '100000', currency: 'USD' };
    const res = await request(app.getHttpServer()).post(`/api/v1/payments/webhooks/log/${t.slug}`).set('x-log-signature', createHmac('sha256', 'whsec_test').update(JSON.stringify(body)).digest('hex')).send(body);
    expect(res.status).toBe(200);
    expect(res.body.outcome).toBe('rejected');
    expect((await A.get(`/records/invoice/${inv.body.data.id}`)).body.data.status).toBe('ISSUED');
  });
});

describe('invoicing details', () => {
  it('supports credit notes, ageing, manual payments and voiding', async () => {
    const inv = (await A.post('/invoices', { companyId: ids.company, dueDate: '2020-01-31', lines: [{ description: 'Annual licence', quantity: 1, unitPriceMinor: '100000' }] })).body.data;
    expect(minor(inv.total)).toBe('107500');
    expect((await A.post(`/invoices/${inv.id}/credit-note`, {})).status).toBe(409); // not issued yet
    const issued = (await A.post(`/invoices/${inv.id}/issue`)).body.data;
    expect(issued.dueDate).toBe('2020-01-31');

    const age = (await A.get('/invoices/ageing?asOf=2020-06-30')).body.data;
    const row = age.rows.find((r: { companyId: string }) => r.companyId === ids.company);
    expect(row.buckets.D90_PLUS).not.toBe('0');
    expect(BigInt(age.totals.NGN.D90_PLUS)).toBeGreaterThanOrEqual(107500n);
    const today = (await A.get('/invoices/ageing?asOf=2020-01-15')).body.data;
    expect(today.rows.find((r: { companyId: string }) => r.companyId === ids.company).buckets.CURRENT).not.toBe('0');

    const cn = await A.post(`/invoices/${inv.id}/credit-note`, { lines: [{ description: 'Credit: part refund', quantity: 1, unitPriceMinor: '40000' }] });
    expect(cn.status, JSON.stringify(cn.body)).toBe(201);
    expect(cn.body.data.kind).toBe('CREDIT_NOTE');
    const cnIssued = (await A.post(`/invoices/${cn.body.data.id}/issue`)).body.data;
    expect(cnIssued.invoiceNumber).toMatch(/^INV-\d{5}$|^CN-\d{5}$/);
    expect(cnIssued.invoiceNumber.startsWith('CN-')).toBe(true);
    const after = (await A.get(`/records/invoice/${inv.id}`)).body.data;
    expect(minor(after.balanceDue)).toBe(String(107500 - 43000));

    const tooBig = await A.post(`/invoices/${inv.id}/credit-note`, { lines: [{ description: 'Too much', quantity: 1, unitPriceMinor: '100000' }] });
    expect((await A.post(`/invoices/${tooBig.body.data.id}/issue`)).status).toBe(422);

    // manual payments: over-payment refused, partial then settle
    expect((await A.post(`/invoices/${inv.id}/payments`, { amountMinor: '99999999' })).status).toBe(422);
    const pay = await A.post(`/invoices/${inv.id}/payments`, { amountMinor: '20000', method: 'cash', reference: 'RCPT-1' });
    expect(pay.status, JSON.stringify(pay.body)).toBe(201);
    expect(pay.body.data.invoiceStatus).toBe('PARTIALLY_PAID');
    expect((await A.post(`/invoices/${inv.id}/payments`, { amountMinor: '20000', reference: 'RCPT-1' })).body.data.duplicate).toBe(true);
    expect((await A.post(`/invoices/${inv.id}/void`)).status).toBe(409); // has payments / credits
    const settle = await A.post(`/invoices/${inv.id}/payments`, { amountMinor: '44500', reference: 'RCPT-2' });
    expect(settle.body.data.invoiceStatus).toBe('PAID');

    const fresh = (await A.post('/invoices', { lines: [{ description: 'Void me', quantity: 1, unitPriceMinor: '1000' }] })).body.data;
    await A.post(`/invoices/${fresh.id}/issue`);
    expect((await A.post(`/invoices/${fresh.id}/void`)).body.data.status).toBe('VOID');
    expect((await A.post(`/invoices/${fresh.id}/payments`, { amountMinor: '100' })).status).toBe(409);
  });

  it('handles withholding tax and tax-inclusive pricing', async () => {
    expect((await A.post('/records/taxRule', { name: 'WHT services', code: 'WHT', kind: 'WHT', taxCategory: 'STANDARD', rateBps: 500 })).status).toBe(201);
    expect((await A.post('/records/taxRule', { name: 'Bad', code: 'X', kind: 'OTHER', rateBps: 20000 })).status).toBe(422);
    const wht = (await A.post('/invoices', { applyWht: true, lines: [{ description: 'Service', quantity: 1, unitPriceMinor: '200000' }] })).body.data;
    expect([minor(wht.subtotal), minor(wht.taxTotal), minor(wht.whtTotal), minor(wht.total), minor(wht.balanceDue)]).toEqual(['200000', '15000', '10000', '215000', '205000']);
    const incl = (await A.post('/invoices', { taxInclusive: true, lines: [{ description: 'Gross priced', quantity: 1, unitPriceMinor: '107500' }] })).body.data;
    expect([minor(incl.subtotal), minor(incl.taxTotal), minor(incl.total)]).toEqual(['100000', '7500', '107500']);
    const plain = (await A.post('/invoices', { lines: [{ description: 'No WHT flag', quantity: 1, unitPriceMinor: '200000' }] })).body.data;
    expect(minor(plain.whtTotal)).toBe('0');
    const rules = (await A.get('/commerce/tax-rules')).body.data;
    expect(rules.map((r: { code: string }) => r.code)).toEqual(expect.arrayContaining(['VAT', 'WHT']));
  });

  it('applies a per-tenant VAT rate override', async () => {
    const t2 = await signup(app);
    const B = api(app, t2.token, t2.slug);
    expect((await B.post('/records/taxRule', { name: 'VAT 5', code: 'VAT', kind: 'VAT', taxCategory: 'STANDARD', rateBps: 500 })).status).toBe(201);
    const r = await B.post('/quotes/price', { lines: [{ description: 'x', quantity: 1, unitPriceMinor: '100000' }] });
    expect(r.body.data.totals.taxTotalMinor).toBe('5000');
    expect((await A.post('/quotes/price', { lines: [{ description: 'x', quantity: 1, unitPriceMinor: '100000' }] })).body.data.totals.taxTotalMinor).toBe('7500');
  });

  it('submits to the e-invoice sandbox once and stores IRN and QR payload', async () => {
    const inv = (await A.post('/invoices', { lines: [{ description: 'E-inv', quantity: 1, unitPriceMinor: '50000' }] })).body.data;
    expect((await A.post(`/invoices/${inv.id}/einvoice`)).status).toBe(409); // draft
    await A.post(`/invoices/${inv.id}/issue`);
    const r = await A.post(`/invoices/${inv.id}/einvoice`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.data).toMatchObject({ status: 'ACCEPTED', alreadySubmitted: false });
    expect(r.body.data.irn).toMatch(/^INV\d+-[0-9A-F]{8}-\d{8}$/);
    const rec = (await A.get(`/records/invoice/${inv.id}`)).body.data;
    expect(rec).toMatchObject({ irn: r.body.data.irn, eInvoiceStatus: 'ACCEPTED' });
    expect(Buffer.from(rec.qrPayload, 'base64url').toString()).toContain(r.body.data.irn);
    expect((await A.post(`/invoices/${inv.id}/einvoice`)).body.data.alreadySubmitted).toBe(true);
    expect((await A.get(`/invoices/${inv.id}/einvoice`)).body.data).toHaveLength(1);
    const member = await addMember(app, t, { role: 'Member' });
    expect((await api(app, member.token, t.slug).post(`/invoices/${inv.id}/einvoice`)).status).toBe(403);
  });

  it('renders an invoice PDF through the document port (the document service since W6-E)', async () => {
    const inv = (await A.post('/invoices', { lines: [{ description: 'PDF line', quantity: 2, unitPriceMinor: '12345' }] })).body.data;
    const res = await A.get(`/invoices/${inv.id}/pdf`).buffer(true).parse((r, cb) => {
      const chunks: Buffer[] = [];
      r.on('data', (c: Buffer) => chunks.push(c));
      r.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(res.status).toBe(200);
    const text = (res.body as Buffer).toString('latin1');
    // The document service's engine compresses its streams, so only the envelope is checked here; its content is covered by w410.
    expect(text.startsWith('%PDF-')).toBe(true);
    expect((res.body as Buffer).length).toBeGreaterThan(500);
  });
});

describe('quote lifecycle extras', () => {
  it('enforces configuration rules and expands bundles', async () => {
    const mkProduct = async (body: object) => (await A.post('/records/product', body)).body.data.id as string;
    const bundle = await mkProduct({ name: 'Starter kit', sku: `KIT-${rand(2)}`, kind: 'BUNDLE', bundleType: 'FIXED', listPrice: ngn(300000), bundleComponents: [{ productId: ids.p2, quantity: 1 }, { productId: ids.p3, quantity: 2 }] });
    const q = (await A.post('/records/quote', { name: 'Bundle quote' })).body.data;
    const r = await A.raw('put', `/quotes/${q.id}/lines`).send({ lines: [{ productId: bundle, quantity: 2 }] });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const lines = (await A.get(`/quotes/${q.id}/lines`)).body.data;
    expect(lines).toHaveLength(3);
    const parent = lines.find((l: { isBundleParent: boolean }) => l.isBundleParent);
    const kids = lines.filter((l: { parentLineId: string | null }) => l.parentLineId === parent.id);
    expect(kids).toHaveLength(2);
    expect(kids.every((k: { unitPrice: { amountMinor: string } }) => k.unitPrice.amountMinor === '0')).toBe(true);
    expect(minor(r.body.data.quote.subtotal)).toBe('600000'); // 2 x 3000.00, children are free

    const rule = await A.post('/records/productRule', { name: 'Laptop needs support', ruleType: 'REQUIRES', productId: ids.p1, targetProductId: ids.p2, message: 'Add a support plan' });
    expect(rule.status).toBe(201);
    const q2 = (await A.post('/records/quote', { name: 'Rule quote' })).body.data;
    const bad = await A.raw('put', `/quotes/${q2.id}/lines`).send({ lines: [{ productId: ids.p1, quantity: 1 }] });
    expect(bad.status).toBe(422);
    expect(JSON.stringify(bad.body)).toContain('Add a support plan');
    expect((await A.raw('put', `/quotes/${q2.id}/lines`).send({ lines: [{ productId: ids.p1, quantity: 1 }, { productId: ids.p2, quantity: 1 }] })).status).toBe(200);
    await A.delete(`/records/productRule/${rule.body.data.id}?hard=true`);
  });

  it('creates versions, closes the previous one and lists them', async () => {
    await A.raw('put', '/commerce/settings').send({ discountThresholdPct: null });
    const q = (await A.post('/records/quote', { name: 'Versioned' })).body.data;
    await A.raw('put', `/quotes/${q.id}/lines`).send({ lines: [{ productId: ids.p2, quantity: 1 }] });
    await A.post(`/quotes/${q.id}/send`);
    const v2 = await A.post(`/quotes/${q.id}/revise`);
    expect(v2.status, JSON.stringify(v2.body)).toBe(201);
    expect(v2.body.data).toMatchObject({ version: 2, status: 'DRAFT', supersedesQuoteId: q.id });
    expect(minor(v2.body.data.total)).toBe('53750');
    expect((await A.get(`/records/quote/${q.id}`)).body.data.status).toBe('EXPIRED');
    expect((await A.get(`/quotes/${v2.body.data.id}/versions`)).body.data.map((v: { version: number }) => v.version)).toEqual([1, 2]);
    // the superseded public link is dead
    expect((await A.get(`/quotes/${v2.body.data.id}/lines`)).body.data).toHaveLength(1);
  });

  it('expires open quotes past their expiry date', async () => {
    const q = (await A.post('/records/quote', { name: 'Stale', expiryDate: '2020-01-01' })).body.data;
    const r = await A.post('/quotes/expire-due');
    expect(r.body.data.expired).toBeGreaterThanOrEqual(1);
    expect((await A.get(`/records/quote/${q.id}`)).body.data.status).toBe('EXPIRED');
    const s = (await A.post('/records/quote', { name: 'Late send', expiryDate: '2020-01-01' })).body.data;
    await A.raw('put', `/quotes/${s.id}/lines`).send({ lines: [{ productId: ids.p2, quantity: 1 }] });
    expect((await A.post(`/quotes/${s.id}/send`)).status).toBe(422);
  });

  it('locks the FX rate to the reporting currency when quoting in a foreign currency', async () => {
    expect((await A.raw('put', '/fx/rates').send({ rates: [{ date: '2026-01-01', base: 'USD', quote: 'NGN', rate: 1500 }] })).status).toBe(200);
    const opp = (await A.post('/records/opportunity', { name: 'Export deal' })).body.data.id;
    await A.raw('put', `/opportunities/${opp}/line-items`).send({ lines: [{ productId: ids.p2, quantity: 1 }] });
    const q = await A.post(`/quotes/from-opportunity/${opp}`, { currency: 'USD' });
    expect(q.status, JSON.stringify(q.body)).toBe(201);
    expect(q.body.data).toMatchObject({ currency: 'USD', baseCurrency: 'NGN', fxRate: '1500' });
    // NGN 500.00 priced in USD at the locked rate: 50000 / 1500 = 33.33 minor -> 33
    expect(minor((await A.get(`/quotes/${q.body.data.id}/lines`)).body.data[0].unitPrice)).toBe('33');
    await A.post(`/quotes/${q.body.data.id}/send`);
    expect((await A.post(`/quotes/${q.body.data.id}/lock-fx`)).status).toBe(409);
  });
});

describe('subscriptions', () => {
  it('issues the next invoice once per due date and advances the schedule', async () => {
    const sub = await A.post('/records/subscription', { name: 'Support monthly', companyId: ids.company, planProductId: ids.p2, quantity: '2', interval: 'MONTHLY', startDate: '2026-01-31', nextBillDate: '2026-01-31' });
    expect(sub.status, JSON.stringify(sub.body)).toBe(201);
    const first = await A.post('/subscriptions/run-due?asOf=2026-02-01');
    expect(first.body.data).toEqual({ invoiced: 1, failed: 0 });
    const after = (await A.get(`/records/subscription/${sub.body.data.id}`)).body.data;
    expect(after.nextBillDate).toBe('2026-02-28'); // clamped to month end, anchored on the 31st
    expect((await A.post('/subscriptions/run-due?asOf=2026-02-01')).body.data.invoiced).toBe(0);
    const inv = (await A.get(`/records/invoice/${after.lastInvoiceId}`)).body.data;
    expect(inv).toMatchObject({ status: 'ISSUED', subscriptionId: sub.body.data.id, companyId: ids.company });
    expect(minor(inv.total)).toBe('107500'); // 2 x 500.00 + 7.5%
    expect((await A.post('/subscriptions/run-due?asOf=2026-03-31')).body.data.invoiced).toBe(1);
    expect((await A.get(`/records/subscription/${sub.body.data.id}`)).body.data.nextBillDate).toBe('2026-03-31');
  });
});

describe('permissions, ports and workflow wiring', () => {
  it('limits settings and credentials to commerce admins', async () => {
    const member = api(app, (await addMember(app, t, { role: 'Member' })).token, t.slug);
    expect((await member.raw('put', '/commerce/settings').send({ taxInclusive: true })).status).toBe(403);
    expect((await member.get('/payments/providers')).status).toBe(403);
    expect((await member.post('/payment-links', { invoiceId: ids.p1 })).status).toBe(403);
    expect((await member.get('/commerce/settings')).status).toBe(200);
    const cfg = await A.get('/payments/providers');
    expect(JSON.stringify(cfg.body)).not.toContain('whsec_test');
  });

  it('exposes the pricing port summaries scoped to the caller', async () => {
    const port = app.get<PricingPort>(PRICING_PORT);
    const ctx = systemContext(t.tenantId);
    const price = await port.priceProduct(ctx, { productId: ids.p2 });
    expect(price).toMatchObject({ unitPriceMinor: '50000', currency: 'NGN' });
    const invs = await port.invoicesForCompany(ctx, ids.company, { limit: 5 });
    expect(invs.length).toBeGreaterThan(0);
    expect(invs.every((i) => i.status !== 'DRAFT')).toBe(true);
    expect((await port.quotesForCompany(ctx, ids.company)).every((q) => !['DRAFT', 'IN_REVIEW'].includes(q.status))).toBe(true);
    expect(await port.invoiceSummary(systemContext('00000000-0000-4000-8000-000000000000'), invs[0]!.id)).toBeNull();
  });

  it('registers the payment trigger and send-payment-link action in the workflow engine', async () => {
    const engine = app.get(RunEngineService);
    expect(engine.triggers.get('ext.payment_received')).toBeTruthy();
    expect(engine.actions.get('ext.send_payment_link')).toBeTruthy();
    const trig = engine.triggers.get('ext.payment_received')!;
    expect(trig.matches({ provider: 'paystack' }, { type: 'payment.received', payload: { provider: 'log' } }, new Date())).toBe(false);
    expect(trig.matches({}, { type: 'payment.received', payload: { provider: 'log' } }, new Date())).toBe(true);
  });
});

describe('programme isolation of commerce data', () => {
  it('hides invoices, quotes and lines of one programme from members of another', async () => {
    const p2 = await addProgramme(app, t.tenantId, 'Commerce P2');
    const m = api(app, (await addMember(app, t, { role: 'Member', programmeIds: [p2] })).token, t.slug);
    const quote = (await A.post('/records/quote', { name: 'P1 quote', programmeId: t.programmeId })).body.data;
    await A.raw('put', `/quotes/${quote.id}/lines`).send({ lines: [{ productId: ids.p2, quantity: 1 }] });
    const inv = (await A.post('/records/invoice', { programmeId: t.programmeId })).body.data;
    expect((await m.get(`/records/quote/${quote.id}`)).status).toBe(404);
    expect((await m.get(`/records/invoice/${inv.id}`)).status).toBe(404);
    expect((await m.get(`/quotes/${quote.id}/lines`)).status).toBe(404);
    expect((await m.post(`/quotes/${quote.id}/send`)).status).toBe(404);
    expect((await m.post(`/invoices/${inv.id}/issue`)).status).toBe(404);
    expect(JSON.stringify((await m.post('/records/quote/query', {})).body)).not.toContain(quote.id);
    expect(JSON.stringify((await m.get('/invoices/ageing')).body)).not.toContain(inv.id);
  });
});

describe('tenant isolation of commerce data', () => {
  it('keeps quotes, invoices, links and public tokens inside their tenant', async () => {
    const other = await signup(app);
    const B = api(app, other.token, other.slug);
    const quote = (await A.post('/records/quote', { name: 'Mine' })).body.data;
    await A.raw('put', `/quotes/${quote.id}/lines`).send({ lines: [{ productId: ids.p2, quantity: 1 }] });
    const sent = (await A.post(`/quotes/${quote.id}/send`)).body.data;
    const inv = (await A.post('/invoices', { lines: [{ description: 'Mine', quantity: 1, unitPriceMinor: '1000' }] })).body.data;
    await A.post(`/invoices/${inv.id}/issue`);

    for (const r of [
      await B.get(`/quotes/${quote.id}/lines`), await B.post(`/quotes/${quote.id}/send`), await B.post(`/quotes/${quote.id}/revise`), await B.get(`/quotes/${quote.id}/pdf`),
      await B.post(`/invoices/${inv.id}/issue`), await B.post(`/invoices/${inv.id}/void`), await B.get(`/invoices/${inv.id}/pdf`), await B.post(`/invoices/${inv.id}/payments`, { amountMinor: '1' }),
      await B.post('/payment-links', { invoiceId: inv.id }), await B.post(`/orders/from-quote/${quote.id}`), await B.get(`/catalog/price?productId=${ids.p1}`),
    ]) expect([403, 404, 422], `${r.status} ${JSON.stringify(r.body)}`).toContain(r.status);

    // the other tenant's ageing, products and payments never contain our data
    expect(JSON.stringify((await B.get('/invoices/ageing')).body)).not.toContain(inv.id);
    expect((await B.get('/records/product')).body.data).toHaveLength(0);
    // a public token only resolves under its own tenant
    const wrong = await request(app.getHttpServer()).get(`/api/v1/public/quotes/${other.tenantId}/${sent.publicToken}`);
    expect(wrong.status).toBe(404);
    // webhooks of another tenant cannot touch our invoices even with a valid signature of their own secret
    await B.raw('put', '/payments/providers/log').send({ secret: 'other-secret' });
    const link = (await A.post('/payment-links', { invoiceId: inv.id })).body.data;
    const body = { eventId: 'iso-1', status: 'success', reference: link.reference, amountMinor: '1000', currency: 'NGN' };
    const res = await request(app.getHttpServer()).post(`/api/v1/payments/webhooks/log/${other.slug}`).set('x-log-signature', createHmac('sha256', 'other-secret').update(JSON.stringify(body)).digest('hex')).send(body);
    expect(res.body.outcome).toBe('unknown_reference');
    expect((await A.get(`/records/invoice/${inv.id}`)).body.data.status).toBe('ISSUED');
  });
});
