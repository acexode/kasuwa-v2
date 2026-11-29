import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import catalog from '../../../messages/en/catalog.json';
import invoiceDoc from '../../../messages/en/invoiceDoc.json';
import invoices from '../../../messages/en/invoices.json';
import payments from '../../../messages/en/payments.json';
import quoteDoc from '../../../messages/en/quoteDoc.json';
import quotes from '../../../messages/en/quotes.json';
import { server } from '@/test/msw';
import { messages, renderApp } from '@/test/render';
import { InvoiceDetail } from '@/features/invoices/invoice-detail';
import { InvoicesPage } from '@/features/invoices/invoices-page';
import { QuoteDetail } from './quote-detail';
import { QuotesPage } from './quotes-page';
import { QuoteBuilder } from './quote-builder';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/', useParams: () => ({ tenant: 'acme' }) };
});

const msgs = { ...messages, catalog, invoiceDoc, invoices, payments, quoteDoc, quotes };
const noRefresh = http.post('/api/v1/auth/refresh', () => new HttpResponse(null, { status: 401 }));
const page = (data: unknown[]) => HttpResponse.json({ data, pageInfo: { endCursor: null, hasNextPage: false } });
const ngn = (n: string) => ({ amountMinor: n, currencyCode: 'NGN' });

describe('quote builder', () => {
  it('shows server-priced live totals for the draft lines', async () => {
    const priceBodies: unknown[] = [];
    server.use(
      noRefresh,
      http.get('/api/v1/records/quote/q1', () => HttpResponse.json({ data: { id: 'q1', name: 'Zenith rollout', quoteNumber: 'Q-00001', status: 'DRAFT', version: 1, currency: 'NGN', priceBookId: null, taxInclusive: false, applyWht: false, expiryDate: null, total: ngn('0'), maxDiscountPct: '0', baseCurrency: 'NGN', fxRate: '1', fxRateDate: null, publicToken: null } })),
      http.get('/api/v1/quotes/q1/lines', () => HttpResponse.json({ data: [{ id: 'l1', productId: 'p1', parentLineId: null, description: 'Laptop', quantity: '2', unitPrice: ngn('100000'), discountPct: '10' }] })),
      http.post('/api/v1/records/product/query', () => page([{ id: 'p1', name: 'Laptop', sku: 'LAP-1' }])),
      http.post('/api/v1/quotes/price', async ({ request }) => {
        priceBodies.push(await request.json());
        return HttpResponse.json({ data: {
          lines: [{ description: 'Laptop', quantity: '2', unitPriceMinor: '100000', discountPct: '10', netMinor: '180000', taxMinor: '13500', totalMinor: '193500', parentIndex: null, effectiveDiscountPct: 10 }],
          totals: { subtotalMinor: '180000', discountTotalMinor: '20000', taxTotalMinor: '13500', whtTotalMinor: '0', totalMinor: '193500', amountDueMinor: '193500' }, maxDiscountPct: 10,
        } });
      }),
    );
    renderApp(<QuoteBuilder quoteId="q1" />, { msgs });
    await waitFor(() => expect(screen.getByTestId('total').textContent).toContain('1,935.00'));
    expect(screen.getByTestId('subtotal').textContent).toContain('1,800.00');
    expect(screen.getByTestId('tax').textContent).toContain('135.00');
    expect(screen.getByTestId('line-total').textContent).toContain('1,935.00');
    expect(priceBodies[0]).toMatchObject({ currency: 'NGN', lines: [{ productId: 'p1', quantity: 2, discountPct: 10 }] });
    expect(screen.getByText('Draft')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Submit for approval/ })).toBeTruthy();
  });

  it('locks editing and explains why while the quote is in review', async () => {
    server.use(
      noRefresh,
      http.get('/api/v1/records/quote/q2', () => HttpResponse.json({ data: { id: 'q2', name: 'Big discount', quoteNumber: 'Q-00002', status: 'IN_REVIEW', version: 1, currency: 'NGN', priceBookId: null, taxInclusive: false, applyWht: false, expiryDate: null, total: ngn('172000'), maxDiscountPct: '20', baseCurrency: null, fxRate: null, fxRateDate: null, publicToken: null } })),
      http.get('/api/v1/quotes/q2/lines', () => HttpResponse.json({ data: [] })),
      http.post('/api/v1/records/product/query', () => page([])),
    );
    renderApp(<QuoteBuilder quoteId="q2" />, { msgs });
    await screen.findByText(/waiting for discount approval/);
    expect(screen.queryByRole('button', { name: 'Save lines' })).toBeNull();
    expect(screen.getByText('In review')).toBeTruthy();
  });
});

const overviewInvoice = {
  currency: 'NGN', tabs: { all: 2, drafts: 1, unpaid: 1, overdue: 1, paid: 0 },
  stats: { outstanding: { amountMinor: '835000015', count: 1 }, overdue: { amountMinor: '835000015', count: 1, topCustomer: 'Chisco Transport' }, collected: { amountMinor: '0', count: 0, avgDays: null }, drafts: { amountMinor: '30999990', count: 1 } },
  ageing: { CURRENT: '0', D1_30: '835000015', D31_60: '0', D61_90: '0', D90_PLUS: '0' }, footer: { sentCount: 1, totalMinor: '835000015', balanceMinor: '835000015' },
  rows: [
    { id: 'i2', number: 'INV-00005', status: 'ISSUED', display: 'OVERDUE', currency: 'NGN', issueDate: '2026-11-01', dueDate: '2026-11-24', daysToDue: -5, totalMinor: '835000015', balanceMinor: '835000015', paidPct: 0, customer: 'Chisco Transport', customerId: 'c1', contact: 'Tope Adewale', owner: 'Demo Admin', latest: { kind: 'sent', at: '2026-11-01' } },
    { id: 'i3', number: null, status: 'DRAFT', display: 'DRAFT', currency: 'NGN', issueDate: null, dueDate: '2026-12-13', daysToDue: 14, totalMinor: '30999990', balanceMinor: '30999990', paidPct: 0, customer: 'Kano Mills', customerId: 'c2', contact: null, owner: 'Demo Admin', latest: { kind: 'notSent', at: null } },
  ],
};

describe('invoices index', () => {
  it('shows the tiles, the ageing bar and a row action for each stage', async () => {
    server.use(noRefresh, http.get('/api/v1/invoices/overview', () => HttpResponse.json({ data: overviewInvoice })));
    renderApp(<InvoicesPage />, { msgs });
    expect(await screen.findByText('INV-00005')).toBeTruthy();
    expect(screen.getByText(/outstanding across 1 invoice · 1 overdue/)).toBeTruthy();
    expect(screen.getByText('Ageing of what’s owed')).toBeTruthy();
    expect(screen.getByText('5 days late')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Send reminder' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Review and send' })).toBeTruthy();
    await userEvent.click(screen.getByRole('tab', { name: /^Drafts/ }));
    expect(screen.queryByText('INV-00005')).toBeNull();
    expect(screen.getByText('Kano Mills')).toBeTruthy();
  });
});

describe('quotes index and record', () => {
  it('lists quotes with the next action for each status', async () => {
    server.use(
      noRefresh,
      http.get('/api/v1/commerce/tax-rules', () => HttpResponse.json({ data: [{ kind: 'VAT', category: 'STANDARD', rateBps: 750 }] })),
      http.post('/api/v1/records/priceBook/query', () => page([])),
      http.get('/api/v1/quotes/overview', () => HttpResponse.json({ data: {
        currency: 'NGN', tabs: { all: 2, drafts: 0, needsApproval: 0, ready: 1, withCustomers: 0, accepted: 1, closed: 0 },
        stats: { drafts: { amountMinor: '0', count: 0 }, ready: { amountMinor: '100000', count: 1, approvedByManager: 1 }, withCustomers: { amountMinor: '0', count: 0, opened: 0 }, accepted: { amountMinor: '300000', count: 1, notInvoiced: 1 } },
        footer: { count: 2, totalMinor: '400000' },
        rows: [
          { id: 'q1', number: 'Q-00005', version: 1, name: 'Concierge', status: 'APPROVED', rawStatus: 'APPROVED', currency: 'NGN', totalMinor: '100000', customer: 'Ikeja Hotel', customerId: 'c1', contact: 'Chukwuma', owner: 'Demo Admin', expiryDate: '2026-12-27', daysLeft: 28, sentAt: null, respondedAt: null, views: null, invoice: null, hasOrder: false },
          { id: 'q2', number: 'Q-00007', version: 1, name: 'Seats', status: 'ACCEPTED', rawStatus: 'ACCEPTED', currency: 'NGN', totalMinor: '300000', customer: 'Dangote', customerId: 'c2', contact: 'Ngozi', owner: 'Demo Admin', expiryDate: '2026-12-27', daysLeft: 28, sentAt: null, respondedAt: '2026-11-28T14:02:00Z', views: null, invoice: null, hasOrder: false },
        ],
      } })),
    );
    renderApp(<QuotesPage />, { msgs });
    expect(await screen.findByText('Q-00005')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Send' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Create order' })).toBeTruthy();
    expect(screen.getByText('Approved · ready to send')).toBeTruthy();
    expect(screen.getByText(/Totals include VAT at 7.5%/)).toBeTruthy();
  });

  it('shows an accepted quote as locked, with who accepted it', async () => {
    server.use(
      noRefresh,
      http.get('/api/v1/records/quote/q2', () => HttpResponse.json({ data: { id: 'q2', name: 'Seats', quoteNumber: 'Q-00007', status: 'ACCEPTED', version: 1, currency: 'NGN', expiryDate: '2026-12-27', subtotal: ngn('3000000'), discountTotal: ngn('0'), taxTotal: ngn('225000'), total: ngn('3225000'), createdAt: '2026-11-28T09:00:00Z', companyId: null, contactId: null } })),
      http.get('/api/v1/quotes/q2/lines', () => HttpResponse.json({ data: [{ id: 'l1', productId: null, parentLineId: null, description: 'Contact centre seat', quantity: '300', unitPrice: ngn('1000000'), lineSubtotal: ngn('3000000'), lineTax: ngn('225000'), lineTotal: ngn('3225000') }] })),
      http.post('/api/v1/records/product/query', () => page([])),
      http.get('/api/v1/quotes/q2/detail', () => HttpResponse.json({ data: {
        company: null, contact: { id: 'p1', name: 'Ngozi Okonkwo', email: null, title: 'Head of Service' }, deal: null, priceBook: null, preparedBy: 'Demo Admin', approvedByManager: false, maxDiscountPct: 0,
        sent: { at: '2026-11-28T00:31:00Z', by: 'Demo Admin' }, approvedAt: null, views: { count: 0, first: null, last: null }, response: { at: '2026-11-28T14:02:00Z', note: null }, order: null, invoice: null,
        events: [{ name: 'quote.accepted', at: '2026-11-28T14:02:00Z', actor: null, properties: {} }],
      } })),
    );
    renderApp(<QuoteDetail quoteId="q2" />, { msgs });
    expect((await screen.findAllByText('Accepted by Ngozi Okonkwo')).length).toBe(2);
    expect(screen.getByText(/Accepted quotes are locked/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Create order' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Duplicate as v2/ })).toBeTruthy();
    expect(screen.getByText('Contact centre seat')).toBeTruthy();
  });
});

describe('invoice detail', () => {
  it('offers payment actions only for open invoices and shows the balance', async () => {
    server.use(
      noRefresh,
      http.get('/api/v1/records/invoice/i1', () => HttpResponse.json({ data: { id: 'i1', invoiceNumber: 'INV-00001', kind: 'INVOICE', status: 'PARTIALLY_PAID', currency: 'NGN', issueDate: '2026-03-01', dueDate: '2026-03-15', subtotal: ngn('100000'), taxTotal: ngn('7500'), whtTotal: ngn('0'), total: ngn('107500'), amountPaid: ngn('50000'), balanceDue: ngn('57500'), irn: null, eInvoiceStatus: 'NOT_SUBMITTED', qrPayload: null, creditedInvoiceId: null } })),
      http.post('/api/v1/records/invoiceLine/query', () => page([{ id: 'il1', description: 'Annual licence', quantity: '1', unitPrice: ngn('100000'), lineTotal: ngn('107500') }])),
      http.get('/api/v1/invoices/i1/detail', () => HttpResponse.json({ data: { company: null, contact: null, quote: null, deal: null, owner: 'Demo Admin', createdAt: '2026-03-01T09:00:00Z', netDays: 14, payBy: ['paystack'], reminders: [], issuedAt: null, issuedBy: null, payments: [], events: [] } })),
      http.post('/api/v1/records/payment/query', () => page([{ id: 'pay1', amount: ngn('50000'), provider: 'log', reference: 'kw_1', status: 'SUCCEEDED', paidAt: null, method: null }])),
    );
    renderApp(<InvoiceDetail invoiceId="i1" />, { msgs });
    await waitFor(() => expect(screen.getByTestId('balance').textContent).toContain('575.00'));
    expect(screen.getByRole('button', { name: /Copy payment link/ })).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'More actions' }));
    expect(await screen.findByRole('menuitem', { name: 'Credit note' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Issue invoice' })).toBeNull();
    expect(screen.getByText('Annual licence')).toBeTruthy();
    expect(screen.getByText(/kw_1/)).toBeTruthy();
  });
});

const DIR = join(__dirname, '../../../messages');
type Json = { [k: string]: string | Json };
const load = (loc: string, ns: string): Json => JSON.parse(readFileSync(join(DIR, loc, `${ns}.json`), 'utf8')) as Json;
const flat = (o: Json, p = ''): [string, string][] => Object.entries(o).flatMap(([k, v]) => (typeof v === 'object' ? flat(v, `${p}${k}.`) : [[`${p}${k}`, v] as [string, string]]));
const args = (s: string) => [...s.matchAll(/\{\s*([A-Za-z_]\w*)\s*[,}]/g)].map((m) => m[1]!).filter((a) => !['one', 'other', 'plural'].includes(a)).sort().join(',');

describe.each(['fr', 'pcm'])('%s catalogs (commerce)', (loc) => {
  it.each(['catalog', 'quotes', 'invoices', 'payments', 'invoiceDoc', 'quoteDoc', 'knowledge', 'service'])('%s has every English key with the same ICU arguments', (ns) => {
    const en = Object.fromEntries(flat(load('en', ns)));
    const tr = Object.fromEntries(flat(load(loc, ns)));
    expect(Object.keys(tr).sort()).toEqual(Object.keys(en).sort());
    for (const [k, v] of Object.entries(en)) {
      expect(args(tr[k]!), k).toBe(args(v));
      expect(tr[k]!.trim(), k).not.toBe('');
    }
  });
});
