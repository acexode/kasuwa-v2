import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import catalog from '../../../messages/en/catalog.json';
import payments from '../../../messages/en/payments.json';
import { server } from '@/test/msw';
import { messages, renderApp } from '@/test/render';
import { CatalogPage } from '../catalog/catalog-page';
import { parseAmount } from '../catalog/product-panel';
import { PaymentsPage } from '../payments/payments-page';
import { SettingsPaymentsPage } from '../payments/settings-payments-page';
import { reasonText } from '../payments/util';
import { niceStep } from '../forecasting/forecast-chart';
import intg from '../../../messages/en/intg.json';
import wsettings from '../../../messages/en/wsettings.json';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/', useParams: () => ({ tenant: 'acme' }) };
});

const msgs = { ...messages, catalog, payments, intg, wsettings };
/** A signed-in member with the given permission flags. */
const signedIn = (flags: string[]) => [
  http.post('/api/v1/auth/refresh', () => HttpResponse.json({ accessToken: 'jwt' })),
  http.get('/api/v1/auth/me', () => HttpResponse.json({ data: { user: { id: 'u1', email: 'ada@acme.test', name: 'Ada' }, memberships: [{ memberId: 'm1', status: 'active', tenant: { id: 't1', slug: 'acme', name: 'Acme' } }] } })),
  http.get('/api/v1/me/profile', () => HttpResponse.json({ data: { id: 'u1', email: 'ada@acme.test', name: 'Ada', permissionFlags: flags, preferences: {} } })),
];
const profile = (flags: string[]) => signedIn(flags)[2]!;

describe('payment helpers', () => {
  const t = (key: string, v?: Record<string, string | number>) => ({ 'reason.sameName': 'same payer name', 'reason.partPayment': `amount is ${v?.pct}% of ${v?.total} (part payment)`, 'reason.exactAmount': 'exact amount' })[key] ?? key;
  it('joins matching reasons into one sentence', () => {
    expect(reasonText([{ code: 'sameName' }, { code: 'partPayment', pct: 40 }], t, (m) => `N${m}`, '45000000')).toBe('Same payer name; amount is 40% of N45000000 (part payment)');
    expect(reasonText([{ code: 'exactAmount' }], t, String, '1')).toBe('Exact amount');
  });
  it('parses typed amounts into minor units', () => {
    expect(parseAmount('45,000.00')).toBe(4_500_000n);
    expect(parseAmount('45000')).toBe(4_500_000n);
    expect(parseAmount('12.5')).toBe(1250n);
    expect(parseAmount('abc')).toBeNull();
    expect(parseAmount('1.234')).toBeNull();
  });
});

describe('forecast chart axis', () => {
  it('keeps to about three gridlines', () => {
    expect(niceStep(446)).toBe(200);
    expect(niceStep(213)).toBe(100);
    expect(niceStep(0.0001)).toBeGreaterThan(0);
  });
});

const overview = {
  currency: 'NGN',
  summary: { receivedToday: { amountMinor: '128450000', count: 14, yesterdayMinor: '107220000' }, matchedToday: { amountMinor: '104800000', count: 11, invoices: 11 }, needsMatching: { amountMinor: '23650000', count: 1, oldestAt: new Date(Date.now() - 2 * 3600_000).toISOString() }, refundsMonth: { amountMinor: '1840000', count: 1 } },
  tabs: { needs: 1, today: 14, month: 186, refunds: 1, failed: 2 },
  providers: [{ provider: 'paystack', connected: true }, { provider: 'flutterwave', connected: false }],
  needsMatching: [{
    id: 'p1', payer: 'Oyo Agro Allied', method: 'bank_transfer', provider: 'manual', reference: 'TRF-77812', narration: null, amountMinor: '18000000', currency: 'NGN', status: 'SUCCEEDED', paidAt: '2026-11-27T09:42:00Z', invoice: null,
    suggestion: { invoiceId: 'i1', number: 'INV-2294', customer: 'Oyo Agro Allied', balanceMinor: '45000000', score: 82, reasons: [{ code: 'sameName' }, { code: 'partPayment', pct: 40 }] },
  }],
  matchedToday: [{ id: 'p2', payer: 'Sunvale Foods Ltd', method: 'card', provider: 'paystack', reference: 'PSK-7Q2K9', narration: null, amountMinor: '45000000', currency: 'NGN', status: 'SUCCEEDED', paidAt: '2026-11-27T10:02:00Z', invoice: { id: 'i9', number: 'INV-2281' } }],
};

describe('payments page', () => {
  it('opens on what needs matching, with a suggested invoice and why, and no provider key form', async () => {
    server.use(...signedIn([]), http.get('/api/v1/payments/reconciliation', () => HttpResponse.json({ data: overview })));
    renderApp(<PaymentsPage />, { msgs });
    expect(await screen.findByText('Oyo Agro Allied')).toBeInTheDocument();
    expect(screen.getByText('RECEIVED TODAY', { exact: false })).toBeInTheDocument();
    expect(screen.getByText('82% match')).toBeInTheDocument();
    expect(screen.getByText(/Same payer name; amount is 40% of/)).toBeInTheDocument();
    expect(screen.getByText('INV-2281')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Needs matching/ })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('Paystack connected')).toBeInTheDocument();
    expect(screen.queryByLabelText('Secret key')).not.toBeInTheDocument();
    // Members do not get the Manage link.
    expect(screen.queryByText('Manage')).not.toBeInTheDocument();
  });

  it('shows the Manage link to admins only', async () => {
    server.use(...signedIn(['COMMERCE_ADMIN']), http.get('/api/v1/payments/reconciliation', () => HttpResponse.json({ data: overview })));
    renderApp(<PaymentsPage />, { msgs });
    expect((await screen.findByText('Manage')).getAttribute('href')).toMatch(/\/settings\/payments$/);
  });

  it('opens the match panel with open invoices and matches', async () => {
    let body: unknown;
    server.use(
      ...signedIn([]),
      http.get('/api/v1/payments/reconciliation', () => HttpResponse.json({ data: overview })),
      http.get('/api/v1/payments/p1/suggestions', () => HttpResponse.json({ data: { payment: overview.needsMatching[0], position: { index: 0, total: 1 }, invoices: [{ invoiceId: 'i1', number: 'INV-2294', customer: 'Oyo Agro Allied', dueDate: '2026-12-04', balanceMinor: '45000000', currency: 'NGN', score: 82, reasons: [] }] } })),
      http.post('/api/v1/payments/p1/match', async ({ request }) => { body = await request.json(); return HttpResponse.json({ data: { invoiceStatus: 'PARTIALLY_PAID' } }); }),
    );
    renderApp(<PaymentsPage />, { msgs });
    await userEvent.click(await screen.findByRole('button', { name: 'Match' }));
    expect(await screen.findByText('1 of 1 needing a match')).toBeInTheDocument();
    expect(screen.getByText(/Part payment: .* will stay due/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Match to INV-2294' }));
    await waitFor(() => expect(body).toEqual({ invoiceId: 'i1', sendReceipt: true, rememberPayer: true }));
  });
});

describe('settings payments page', () => {
  it('lets admins save keys and keeps everyone else out', async () => {
    server.use(...signedIn(['COMMERCE_ADMIN']), http.get('/api/v1/payments/providers', () => HttpResponse.json({ data: [{ provider: 'paystack', configured: true, isActive: true, publicKey: null }] })));
    const { unmount } = renderApp(<SettingsPaymentsPage />, { msgs });
    expect(await screen.findByLabelText('Secret key')).toBeInTheDocument();
    expect(screen.getByText(/\/api\/v1\/payments\/webhooks\/paystack\//)).toBeInTheDocument();
    unmount();
    server.use(profile([]));
    renderApp(<SettingsPaymentsPage />, { msgs });
    expect(await screen.findByText('Only admins can manage payment providers.')).toBeInTheDocument();
    expect(screen.queryByLabelText('Secret key')).not.toBeInTheDocument();
  });
});

describe('product catalogue page', () => {
  const products = [
    { id: 'a', name: 'Contact centre seat', sku: 'KS-SEAT', description: 'Agent licence', unit: 'seat', kind: 'SERVICE', taxCategory: 'STANDARD', billingPeriod: 'MONTHLY', listPrice: { amountMinor: '8500000', currencyCode: 'NGN' }, isActive: true },
    { id: 'b', name: 'Old plan', sku: 'KS-OLD', description: null, unit: null, kind: 'PRODUCT', taxCategory: 'STANDARD', billingPeriod: 'ONE_OFF', listPrice: null, isActive: false },
  ];
  const wire = () => server.use(
    ...signedIn([]),
    http.post('/api/v1/records/product/query', () => HttpResponse.json({ data: products })),
    http.post('/api/v1/records/priceBook/query', () => HttpResponse.json({ data: [{ id: 'pb', name: 'Standard', currency: 'NGN', isStandard: true, isActive: true }] })),
    http.post('/api/v1/records/discountSchedule/query', () => HttpResponse.json({ data: [] })),
    http.get('/api/v1/catalog/product-stats', () => HttpResponse.json({ data: { priceBookCount: 3, quarter: 4, products: [{ productId: 'a', priceBooks: 2, quotes: 41 }] } })),
    http.get('/api/v1/commerce/settings', () => HttpResponse.json({ data: { defaultCurrency: 'NGN', taxInclusive: false } })),
    http.get('/api/v1/commerce/tax-rules', () => HttpResponse.json({ data: [{ code: 'VAT', kind: 'VAT', category: 'STANDARD', rateBps: 750 }] })),
  );

  it('shows the full-width table with billing, price books and quotes, filtered to active by default', async () => {
    wire();
    renderApp(<CatalogPage />, { msgs });
    expect(await screen.findByText('Contact centre seat')).toBeInTheDocument();
    expect(screen.getByText('Monthly · per seat')).toBeInTheDocument();
    expect(screen.getByText('2 of 3')).toBeInTheDocument();
    expect(screen.getByText('41')).toBeInTheDocument();
    expect(screen.getByText('Quotes · Q4')).toBeInTheDocument();
    expect(screen.getByText('Prices exclude VAT at 7.5% · NGN price book is the default')).toBeInTheDocument();
    expect(screen.queryByText('Old plan')).not.toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Price books/ })).toBeInTheDocument();
  });

  it('opens the New product panel with the VAT-inclusive price and creates the product', async () => {
    wire();
    let created: Record<string, unknown> | undefined;
    server.use(http.post('/api/v1/records/product', async ({ request }) => { created = (await request.json()) as Record<string, unknown>; return HttpResponse.json({ data: { id: 'new' } }, { status: 201 }); }), http.post('/api/v1/records/priceBookEntry', () => HttpResponse.json({ data: { id: 'e' } }, { status: 201 })));
    renderApp(<CatalogPage />, { msgs });
    await userEvent.click(await screen.findByRole('button', { name: /New product/ }));
    expect(await screen.findByText('Appears in quotes once saved')).toBeInTheDocument();
    const name = screen.getByText('Name').closest('label')!.querySelector('input')!;
    await userEvent.clear(name);
    await userEvent.type(name, 'Voice storage');
    await userEvent.click(screen.getByRole('tab', { name: 'Monthly' }));
    const price = screen.getAllByText('List price').at(-1)!.closest('label')!.querySelector('input')!;
    await userEvent.type(price, '45000');
    expect(await screen.findByText(/with VAT/)).toHaveTextContent('48,375.00');
    await userEvent.click(screen.getByRole('button', { name: 'Save product' }));
    await waitFor(() => expect(created).toMatchObject({ name: 'Voice storage', billingPeriod: 'MONTHLY', kind: 'SERVICE', taxCategory: 'STANDARD', listPrice: { amountMinor: '4500000', currencyCode: 'NGN' } }));
  });
});
