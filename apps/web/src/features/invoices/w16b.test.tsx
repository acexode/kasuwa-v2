import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import catalog from '../../../messages/en/catalog.json';
import invoiceDoc from '../../../messages/en/invoiceDoc.json';
import invoiceSettings from '../../../messages/en/invoiceSettings.json';
import invoices from '../../../messages/en/invoices.json';
import payments from '../../../messages/en/payments.json';
import publicInvoice from '../../../messages/en/publicInvoice.json';
import quoteDoc from '../../../messages/en/quoteDoc.json';
import quotes from '../../../messages/en/quotes.json';
import { server } from '@/test/msw';
import { messages, renderApp } from '@/test/render';
import { daysOf, dueFrom, termsBody, termsFromDays } from './payment-terms';
import { InvoiceDetail } from './invoice-detail';
import { PublicInvoicePage } from './public-invoice-page';
import { SettingsInvoicesPage } from './settings-invoices-page';
import intg from '../../../messages/en/intg.json';
import wsettings from '../../../messages/en/wsettings.json';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/', useParams: () => ({ tenant: 'acme' }) };
});

const msgs = { ...messages, catalog, invoiceDoc, invoiceSettings, invoices, payments, publicInvoice, quoteDoc, quotes, intg, wsettings };
const noRefresh = http.post('/api/v1/auth/refresh', () => new HttpResponse(null, { status: 401 }));
const page = (data: unknown[]) => HttpResponse.json({ data, pageInfo: { endCursor: null, hasNextPage: false } });
const ngn = (n: string) => ({ amountMinor: n, currencyCode: 'NGN' });

describe('payment terms helpers', () => {
  it('turns terms into days and API fields', () => {
    expect(daysOf({ code: 'NET_30', customDays: '' })).toBe(30);
    expect(daysOf({ code: 'DUE_ON_RECEIPT', customDays: '' })).toBe(0);
    expect(daysOf({ code: 'CUSTOM', customDays: '45' })).toBe(45);
    expect(daysOf({ code: 'CUSTOM', customDays: '' })).toBeNull();
    expect(daysOf({ code: 'CUSTOM', customDays: '999' })).toBeNull();
    expect(termsBody({ code: 'NET_7', customDays: '' })).toEqual({ paymentTerms: 'NET_7' });
    expect(termsBody({ code: 'CUSTOM', customDays: '21' })).toEqual({ paymentTerms: 'CUSTOM', paymentTermsDays: 21 });
  });
  it('maps the workspace default to a preset and computes due dates', () => {
    expect(termsFromDays(14).code).toBe('NET_14');
    expect(termsFromDays(21)).toEqual({ code: 'CUSTOM', customDays: '21' });
    expect(dueFrom(30, new Date(2026, 10, 23))).toBe('2026-12-23');
  });
});

describe('invoice detail: reminders, views and PO number', () => {
  const detail = {
    company: null, contact: { id: 'c1', name: 'Tope Adewale', email: 'tope@x.test' }, quote: null, deal: null, owner: 'Demo Admin', createdAt: '2026-10-23T09:00:00Z', netDays: 30, payBy: ['paystack'],
    publicPath: '/i/tok', poNumber: 'CT-PO-118', paymentTerms: { code: 'NET_30', days: 30 }, views: { count: 3, first: '2026-11-20T09:00:00Z', last: '2026-11-24T18:12:00Z', lastVia: 'whatsapp' }, sentVia: ['whatsapp', 'email'],
    autoReminders: { enabled: true, workspaceEnabled: true, next: { stepId: 'late-7', channel: 'whatsapp', at: '2026-11-30T08:00:00Z', kind: 'late', days: 7 } },
    reminders: [
      { at: '2026-11-23T08:00:00Z', by: null, channel: 'email', auto: true, kind: 'on', days: 0, state: 'opened' },
      { at: '2026-11-20T08:00:00Z', by: null, channel: 'whatsapp', auto: true, kind: 'before', days: 3, state: 'read' },
    ],
    issuedAt: '2026-10-23T09:41:00Z', issuedBy: 'Demo Admin', payments: [], events: [{ name: 'invoice.viewed', at: '2026-11-24T18:12:00Z', actor: 'Customer (public link)', properties: { via: 'whatsapp' } }],
  };

  it('shows Viewed, Sent on WhatsApp and email, the PO number and the Reminders card with sent, read and next items', async () => {
    let toggled: unknown = null;
    server.use(
      noRefresh,
      http.get('/api/v1/records/invoice/i1', () => HttpResponse.json({ data: { id: 'i1', invoiceNumber: 'INV-00006', kind: 'INVOICE', status: 'ISSUED', currency: 'NGN', issueDate: '2026-10-23', dueDate: '2026-11-23', subtotal: ngn('100000'), taxTotal: ngn('7500'), whtTotal: ngn('0'), total: ngn('107500'), amountPaid: ngn('0'), balanceDue: ngn('107500'), irn: null, eInvoiceStatus: 'NOT_SUBMITTED', qrPayload: null, creditedInvoiceId: null } })),
      http.post('/api/v1/records/invoiceLine/query', () => page([])),
      http.get('/api/v1/invoices/i1/detail', () => HttpResponse.json({ data: detail })),
      http.post('/api/v1/records/payment/query', () => page([])),
      http.post('/api/v1/invoices/i1/auto-reminders', async ({ request }) => { toggled = await request.json(); return HttpResponse.json({ data: { id: 'i1', enabled: false } }); }),
    );
    renderApp(<InvoiceDetail invoiceId="i1" />, { msgs });
    expect(await screen.findByText('CT-PO-118')).toBeTruthy();
    expect(screen.getByText(/Opened the link 3 times/)).toBeTruthy();
    expect(screen.getByText(/WhatsApp and email/)).toBeTruthy();
    expect(screen.getByText('Before due · WhatsApp')).toBeTruthy();
    expect(screen.getByText('On due date · email')).toBeTruthy();
    expect(screen.getByText(/Sent 20 Nov · read/)).toBeTruthy();
    expect(screen.getByText(/Sent 23 Nov · opened/)).toBeTruthy();
    expect(screen.getByText('Next: 7 days late · WhatsApp')).toBeTruthy();
    expect(screen.getByText(/The customer viewed the invoice|viewed the invoice/)).toBeTruthy();
    await userEvent.click(screen.getByRole('switch', { name: 'Automatic reminders' }));
    await waitFor(() => expect(toggled).toEqual({ enabled: false }));
  });
});

describe('public invoice page', () => {
  const view = {
    seller: 'Demo Workspace', billTo: 'Chisco Transport', number: 'INV-00006', kind: 'INVOICE', status: 'ISSUED', currency: 'NGN', issueDate: '2026-10-23', dueDate: '2099-11-23', poNumber: 'CT-PO-118', paymentTerms: 'NET_30', paymentTermsDays: null, notes: null, irn: null,
    subtotal: ngn('100000'), discountTotal: ngn('0'), taxTotal: ngn('7500'), whtTotal: ngn('0'), total: ngn('107500'), amountPaid: ngn('0'), balanceDue: ngn('107500'),
    lines: [{ description: 'Dispatch hotline', quantity: '1', unitPrice: ngn('100000'), lineTotal: ngn('107500') }], canPay: true,
  };

  it('shows the invoice with PO number and terms, and opens the payment link on Pay', async () => {
    const assign = vi.fn();
    Object.defineProperty(window, 'location', { value: { ...window.location, assign }, writable: true });
    server.use(
      http.get('/api/v1/public/invoices/tok', () => HttpResponse.json({ data: view })),
      http.post('/api/v1/public/invoices/tok/pay', () => HttpResponse.json({ data: { url: 'https://pay.test/abc' } })),
    );
    renderApp(<PublicInvoicePage token="tok" />, { msgs });
    expect(await screen.findByText('INV-00006')).toBeTruthy();
    expect(screen.getByText('CT-PO-118')).toBeTruthy();
    expect(screen.getByText('Net 30')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: /Pay/ }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://pay.test/abc'));
  });

  it('offers no Pay button once paid, and says so for a bad link', async () => {
    server.use(http.get('/api/v1/public/invoices/paid', () => HttpResponse.json({ data: { ...view, status: 'PAID', canPay: false, balanceDue: ngn('0') } })), http.get('/api/v1/public/invoices/bad', () => new HttpResponse(null, { status: 404 })));
    const first = renderApp(<PublicInvoicePage token="paid" />, { msgs });
    expect(await screen.findByText('Paid in full. Thank you.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Pay/ })).toBeNull();
    first.unmount();
    renderApp(<PublicInvoicePage token="bad" />, { msgs });
    expect(await screen.findByText('This invoice link is not valid.')).toBeTruthy();
  });
});

describe('Settings → Invoices', () => {
  it('edits the schedule and saves it with the default terms', async () => {
    let body: { paymentTermsDays?: number; invoiceReminders?: { steps: { offsetDays: number; channel: string }[] } } = {};
    server.use(
      http.post('/api/v1/auth/refresh', () => HttpResponse.json({ accessToken: 'jwt' })),
      http.get('/api/v1/auth/me', () => HttpResponse.json({ data: { user: { id: 'u1', email: 'ada@acme.test', name: 'Ada' }, memberships: [{ memberId: 'm1', status: 'active', tenant: { id: 't1', slug: 'acme', name: 'Acme' } }] } })),
      http.get('/api/v1/me/profile', () => HttpResponse.json({ data: { id: 'u1', email: 'ada@acme.test', name: 'Ada', permissionFlags: ['COMMERCE_ADMIN'], preferences: {} } })),
      http.get('/api/v1/commerce/settings', () => HttpResponse.json({ data: { paymentTermsDays: 14, invoiceReminders: { enabled: true, sendHour: 9, steps: [{ id: 'due', offsetDays: 0, channel: 'email' }] } } })),
      http.put('/api/v1/commerce/settings', async ({ request }) => { body = (await request.json()) as typeof body; return HttpResponse.json({ data: {} }); }),
    );
    renderApp(<SettingsInvoicesPage />, { msgs });
    await userEvent.click(await screen.findByRole('button', { name: 'Add a reminder' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(body.invoiceReminders?.steps.map((s) => s.offsetDays)).toEqual([0, 3]));
    expect(body.paymentTermsDays).toBe(14);
  });
});

describe('Settings → Invoices send on issue and Meta submission (W16-C)', () => {
  const adminHandlers = () => [
    http.post('/api/v1/auth/refresh', () => HttpResponse.json({ accessToken: 'jwt' })),
    http.get('/api/v1/auth/me', () => HttpResponse.json({ data: { user: { id: 'u1', email: 'ada@acme.test', name: 'Ada' }, memberships: [{ memberId: 'm1', status: 'active', tenant: { id: 't1', slug: 'acme', name: 'Acme' } }] } })),
    http.get('/api/v1/me/profile', () => HttpResponse.json({ data: { id: 'u1', email: 'ada@acme.test', name: 'Ada', permissionFlags: ['COMMERCE_ADMIN'], preferences: {} } })),
  ];
  const settings = (extra: object = {}) => http.get('/api/v1/commerce/settings', () => HttpResponse.json({ data: { paymentTermsDays: 14, invoiceReminders: { enabled: true, sendHour: 9, steps: [] }, ...extra } }));

  it('is off by default and saves the channels when switched on', async () => {
    let body: { autoSendInvoices?: { enabled: boolean; channels: string[] } } = {};
    server.use(
      ...adminHandlers(), settings(),
      http.put('/api/v1/commerce/settings', async ({ request }) => { body = (await request.json()) as typeof body; return HttpResponse.json({ data: {} }); }),
    );
    renderApp(<SettingsInvoicesPage />, { msgs });
    const sw = await screen.findByRole('switch', { name: 'Send invoices when issued' });
    expect(sw).not.toBeChecked();
    await userEvent.click(sw);
    await userEvent.click(screen.getByRole('checkbox', { name: 'WhatsApp' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(body.autoSendInvoices).toEqual({ enabled: true, channels: ['email'] }));
  });

  it('submits the invoice_reminder template to Meta and shows the Meta error', async () => {
    server.use(
      ...adminHandlers(), settings(),
      http.post('/api/v1/channels/templates/submit-standard', () => HttpResponse.json({ data: [{ id: 't1', language: 'en', accountId: 'a', ok: true, status: 'PENDING' }, { id: 't2', language: 'fr', accountId: 'a', ok: false, error: '(#200) Requires whatsapp_business_management permission' }] })),
    );
    renderApp(<SettingsInvoicesPage />, { msgs });
    await userEvent.click(await screen.findByRole('button', { name: 'Submit to Meta' }));
    expect(await screen.findByText(/EN template submitted/)).toBeInTheDocument();
    expect(await screen.findByRole('alert')).toHaveTextContent('whatsapp_business_management');
  });
});

const DIR = join(__dirname, '../../../messages');
type Json = { [k: string]: string | Json };
const load = (loc: string, ns: string): Json => JSON.parse(readFileSync(join(DIR, loc, `${ns}.json`), 'utf8')) as Json;
const flat = (o: Json, p = ''): [string, string][] => Object.entries(o).flatMap(([k, v]) => (typeof v === 'object' ? flat(v, `${p}${k}.`) : [[`${p}${k}`, v] as [string, string]]));
const args = (s: string) => [...s.matchAll(/\{\s*([A-Za-z_]\w*)\s*[,}]/g)].map((m) => m[1]!).filter((a) => !['one', 'other', 'plural'].includes(a)).sort().join(',');

describe.each(['fr', 'pcm'])('%s catalogs (W16-B)', (loc) => {
  it.each(['invoiceSettings', 'publicInvoice', 'invoiceDoc', 'quoteDoc'])('%s has every English key with the same ICU arguments', (ns) => {
    const en = Object.fromEntries(flat(load('en', ns)));
    const tr = Object.fromEntries(flat(load(loc, ns)));
    expect(Object.keys(tr).sort()).toEqual(Object.keys(en).sort());
    for (const [k, v] of Object.entries(en)) {
      expect(args(tr[k]!), k).toBe(args(v));
      expect(tr[k]!.trim(), k).not.toBe('');
    }
  });
});
