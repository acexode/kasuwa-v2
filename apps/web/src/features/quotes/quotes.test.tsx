import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import catalog from '../../../messages/en/catalog.json';
import invoices from '../../../messages/en/invoices.json';
import payments from '../../../messages/en/payments.json';
import quotes from '../../../messages/en/quotes.json';
import { server } from '@/test/msw';
import { messages, renderApp } from '@/test/render';
import { InvoiceDetail } from '@/features/invoices/invoice-detail';
import { QuoteBuilder } from './quote-builder';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/', useParams: () => ({ tenant: 'acme' }) };
});

const msgs = { ...messages, catalog, invoices, payments, quotes };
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

describe('invoice detail', () => {
  it('offers payment actions only for open invoices and shows the balance', async () => {
    server.use(
      noRefresh,
      http.get('/api/v1/records/invoice/i1', () => HttpResponse.json({ data: { id: 'i1', invoiceNumber: 'INV-00001', kind: 'INVOICE', status: 'PARTIALLY_PAID', currency: 'NGN', issueDate: '2026-03-01', dueDate: '2026-03-15', subtotal: ngn('100000'), taxTotal: ngn('7500'), whtTotal: ngn('0'), total: ngn('107500'), amountPaid: ngn('50000'), balanceDue: ngn('57500'), irn: null, eInvoiceStatus: 'NOT_SUBMITTED', qrPayload: null, creditedInvoiceId: null } })),
      http.post('/api/v1/records/invoiceLine/query', () => page([{ id: 'il1', description: 'Annual licence', quantity: '1', unitPrice: ngn('100000'), lineTotal: ngn('107500') }])),
      http.post('/api/v1/records/payment/query', () => page([{ id: 'pay1', amount: ngn('50000'), provider: 'log', reference: 'kw_1', status: 'SUCCEEDED', paidAt: null, method: null }])),
    );
    renderApp(<InvoiceDetail invoiceId="i1" />, { msgs });
    await waitFor(() => expect(screen.getByTestId('balance').textContent).toContain('575.00'));
    expect(screen.getByRole('button', { name: /Payment link/ })).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'More' }));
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
  it.each(['catalog', 'quotes', 'invoices', 'payments'])('%s has every English key with the same ICU arguments', (ns) => {
    const en = Object.fromEntries(flat(load('en', ns)));
    const tr = Object.fromEntries(flat(load(loc, ns)));
    expect(Object.keys(tr).sort()).toEqual(Object.keys(en).sort());
    for (const [k, v] of Object.entries(en)) {
      expect(args(tr[k]!), k).toBe(args(v));
      expect(tr[k]!.trim(), k).not.toBe('');
    }
  });
});
