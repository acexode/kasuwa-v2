import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import appsMsgs from '../../../../messages/en/apps.json';
import chatops from '../../../../messages/en/chatops.json';
import developers from '../../../../messages/en/developers.json';
import intg from '../../../../messages/en/intg.json';
import invoiceSettings from '../../../../messages/en/invoiceSettings.json';
import marketplace from '../../../../messages/en/marketplace.json';
import mktD from '../../../../messages/en/mktD.json';
import partnersMsgs from '../../../../messages/en/partners.json';
import payments from '../../../../messages/en/payments.json';
import wsettings from '../../../../messages/en/wsettings.json';
import { server } from '@/test/msw';
import { messages, renderApp } from '@/test/render';
import { PartnersAdminPage } from '@/features/partners/admin-partners';
import { ChatOpsAdminPage } from '@/features/chatops/admin-chatops';
import { SettingsInvoicesPage } from '@/features/invoices/settings-invoices-page';
import { SettingsMarketingPage } from '@/features/marketing/settings-marketing-page';
import { SettingsPaymentsPage } from '@/features/payments/settings-payments-page';
import { DeveloperPage } from '../apps/developer-page';
import { InstalledAppsPage } from '../apps/installed-apps-page';
import { FunctionsPage } from '../developers/functions-page';
import { WebhooksPage } from '../developers/webhooks-page';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/', useParams: () => ({ tenant: 'acme' }) };
});

const msgs = { ...messages, apps: appsMsgs, chatops, developers, intg, invoiceSettings, marketplace, mktD, partners: partnersMsgs, payments, wsettings };
const me = (flags: string[]) => [
  http.post('/api/v1/auth/refresh', () => HttpResponse.json({ accessToken: 'jwt' })),
  http.get('/api/v1/auth/me', () => HttpResponse.json({ data: { user: { id: 'u1', email: 'ada@acme.test', name: 'Ada' }, memberships: [{ memberId: 'm1', status: 'active', tenant: { id: 't1', slug: 'acme', name: 'Acme' } }] } })),
  http.get('/api/v1/me/profile', () => HttpResponse.json({ data: { id: 'u1', email: 'ada@acme.test', name: 'Ada', permissionFlags: flags, preferences: {} } })),
];
const list = (data: unknown[]) => HttpResponse.json({ data, pageInfo: { hasNextPage: false }, totalCount: data.length });
const billing = { model: 'free' as const };
const listing = (slug: string, name: string, category: string | null) => ({ slug, name, description: `${name} does things`, source: 'bundled', version: '1.0.0', author: null, icon: null, category, homepage: null, isFeatured: false, billing });

describe('Apps (installed)', () => {
  it('shows installed cards with what the app can touch, then popular apps filtered by category', async () => {
    server.use(
      http.get('/api/v1/apps/installed', () => HttpResponse.json({ data: [{ id: 'i1', slug: 'zoho', name: 'Zoho Books', version: '2.1.0', status: 'installed', error: null, health: { ok: false, checkedAt: '2026-11-27T10:00:00Z' }, installedAt: '2026-10-03T10:00:00Z', icon: null, permissions: { flags: [], broad: [], network: [], secrets: [], objectAccess: [{ object: 'invoice', actions: ['read', 'update'] }, { object: 'company', actions: ['read'] }] } }] })),
      http.get('/api/v1/apps/marketplace', () => HttpResponse.json({ data: [listing('zoho', 'Zoho Books', 'accounting'), listing('sage', 'Sage Cloud', 'accounting'), listing('shopify', 'Shopify', 'ecommerce')] })),
      http.get('/api/v1/apps/registrations', () => HttpResponse.json({ data: [] })),
    );
    renderApp(<InstalledAppsPage />, { msgs });
    expect(await screen.findByText('Needs attention')).toBeInTheDocument();
    expect(screen.getByText('Can change: Invoice')).toBeInTheDocument();
    expect(screen.getByText('Can read: Invoice, Company')).toBeInTheDocument();
    expect(await screen.findByText('Sage Cloud')).toBeInTheDocument();
    // An installed app is not offered again.
    expect(screen.queryByRole('link', { name: 'Install Zoho Books' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Ecommerce' }));
    expect(screen.queryByText('Sage Cloud')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Install Shopify' })).toHaveAttribute('href', '/acme/marketplace/shopify');
    expect(screen.getByRole('link', { name: /^Installed/ })).toHaveAttribute('href', '/acme/settings/apps');
  });
});

describe('Apps (developer)', () => {
  it('lists registered apps, shows the CLI steps and imports from npm', async () => {
    let body: unknown;
    server.use(
      http.get('/api/v1/apps/installed', () => HttpResponse.json({ data: [] })),
      http.get('/api/v1/apps/registrations', () => HttpResponse.json({ data: [{ id: 'r1', slug: 'app_fleet', name: 'Fleet tracker', description: '', sourceType: 'npm', latestVersion: '1.3.0', isPublic: false, isFeatured: false }] })),
      http.post('/api/v1/apps/marketplace/import', async ({ request }) => { body = await request.json(); return HttpResponse.json({ data: {} }); }),
    );
    renderApp(<DeveloperPage />, { msgs });
    expect(await screen.findByText('Fleet tracker')).toBeInTheDocument();
    expect(screen.getByText('1.3.0')).toBeInTheDocument();
    expect(screen.getByLabelText('Build with the CLI')).toHaveTextContent('kasuwa app apply');
    await userEvent.type(screen.getByLabelText('Or import from npm'), '@sahel/kasuwa-fleet');
    await userEvent.click(screen.getByRole('button', { name: 'Import' }));
    await waitFor(() => expect(body).toEqual({ npm: '@sahel/kasuwa-fleet' }));
  });
});

describe('Chat integrations', () => {
  it('shows a workspace with one switch per alert and saves the routes when one is turned on', async () => {
    let put: unknown;
    server.use(
      http.get('/api/v1/chatops/installs', () => HttpResponse.json({ data: [{ id: 'c1', provider: 'slack', teamName: 'Sahel Logistics', externalTeamId: 'T1', defaultChannel: '#general', createdAt: '2026-11-04T09:00:00Z' }] })),
      http.get('/api/v1/chatops/installs/c1/routes', () => HttpResponse.json({ data: [{ eventType: 'approval', channel: '#finance', enabled: true }] })),
      http.put('/api/v1/chatops/installs/c1/routes', async ({ request }) => { put = await request.json(); return HttpResponse.json({ data: [] }); }),
      http.get('/api/v1/chatops/links', () => HttpResponse.json({ data: [{ id: 'l1', provider: 'slack', teamName: 'Sahel Logistics', createdAt: '2026-11-04T09:00:00Z' }] })),
      http.get('/api/v1/chatops/messages', () => HttpResponse.json({ data: [] })),
    );
    renderApp(<ChatOpsAdminPage />, { msgs });
    expect(await screen.findByText(/Slack · Sahel Logistics/)).toBeInTheDocument();
    expect(await screen.findByRole('switch', { name: 'Approvals' })).toBeChecked();
    expect(screen.getByRole('switch', { name: 'Mentions' })).not.toBeChecked();
    expect(screen.getByLabelText('Where to post: Approvals')).toHaveValue('#finance');
    await userEvent.click(screen.getByRole('switch', { name: 'Mentions' }));
    await waitFor(() => expect(put).toEqual([{ eventType: 'approval', channel: '#finance' }, { eventType: 'mention', channel: '#general' }]));
    expect(screen.getByText('/kasuwa approve <id>')).toBeInTheDocument();
    expect(screen.getByText('Connect Teams')).toBeInTheDocument();
  });
});

describe('Webhooks', () => {
  it('shows the seven-day success rate and a failing banner with the failing endpoint', async () => {
    const day = (n: number) => new Date(Date.now() - n * 3_600_000).toISOString();
    const dead = (id: string, h: number) => ({ id, eventType: 'order.created', status: 'DEAD', attempts: 8, createdAt: day(h), log: [{ at: day(h), attempt: 8, status: 500, durationMs: 90 }] });
    const ok = (id: string, h: number) => ({ id, eventType: 'deal.won', status: 'DELIVERED', attempts: 1, createdAt: day(h), log: [{ at: day(h), attempt: 1, status: 200, durationMs: 182 }] });
    server.use(
      http.get('*/api/v1/webhooks', () => list([
        { id: 'h1', url: 'https://etl.sahel.ng/kasuwa', eventPatterns: ['deal.*', 'invoice.*'], isActive: true, description: 'Data warehouse sync' },
        { id: 'h2', url: 'https://erp.sahelgroup.com/hook', eventPatterns: ['order.created'], isActive: true, description: 'Old ERP bridge' },
      ])),
      http.get('*/api/v1/webhooks/h1/deliveries', () => list([ok('d1', 1), ok('d2', 2)])),
      http.get('*/api/v1/webhooks/h2/deliveries', () => list([dead('d3', 1), dead('d4', 2), ok('d5', 3)])),
    );
    renderApp(<WebhooksPage />, { msgs });
    expect(await screen.findByText('100%')).toBeInTheDocument();
    expect(await screen.findByText('33.3%')).toBeInTheDocument();
    expect(screen.getByText(/Old ERP bridge has failed 2 times/)).toBeInTheDocument();
    expect(screen.getByText('deal.*')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'View errors' }));
    expect(await screen.findByText('Recent deliveries · Old ERP bridge')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Replay' })).toHaveLength(2);
  });
});

describe('Functions', () => {
  it('lists functions with their trigger, opens the first and saves an edit', async () => {
    let put: { name?: string; code?: string } = {};
    const fn = { id: 'f1', name: 'calculate_vat', code: 'return 1;', timeoutMs: 5000, isActive: true, triggers: { event: { pattern: 'quote.saved' } } };
    server.use(
      http.get('*/api/v1/logic-functions', () => list([fn, { ...fn, id: 'f2', name: 'assign_by_lga', triggers: {} }])),
      http.get('*/api/v1/logic-functions/f1/logs', () => list([{ id: 'l1', triggerType: 'event', ok: true, durationMs: 41, logs: [], createdAt: new Date().toISOString() }, { id: 'l2', triggerType: 'event', ok: false, durationMs: 212, logs: [], error: 'boom', createdAt: new Date().toISOString() }])),
      http.put('*/api/v1/logic-functions/f1', async ({ request }) => { put = (await request.json()) as typeof put; return HttpResponse.json({ data: { ...fn, ...put } }); }),
    );
    renderApp(<FunctionsPage />, { msgs });
    expect(await screen.findByText('On quote.saved')).toBeInTheDocument();
    expect(screen.getByText('Run by hand or by a workflow')).toBeInTheDocument();
    expect(await screen.findByText('calculate_vat.ts')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText('Slowest').nextSibling).toHaveTextContent('212 ms'));
    expect(screen.getByText('Errors').nextSibling).toHaveTextContent('1');
    await userEvent.clear(screen.getByLabelText('Code'));
    await userEvent.type(screen.getByLabelText('Code'), 'return 2;');
    await userEvent.click(await screen.findByRole('button', { name: 'Save' }));
    await waitFor(() => expect(put.code).toBe('return 2;'));
  });
});

describe('Partner programme', () => {
  const deal = { id: 'd1', name: 'Support desk', customerName: 'Lekki Health', partnerId: 'p1', amount: { amountMinor: '840000000', currencyCode: 'NGN' }, status: 'SUBMITTED', conflicts: [{ type: 'opportunity', name: 'Lekki deal', stage: 'Proposal' }], approvalRequestId: null };
  const wire = (extra: Parameters<typeof server.use> = []) => server.use(
    http.get('/api/v1/records/partner', () => HttpResponse.json({ data: [{ id: 'p1', name: 'Zenith Tech Solutions', tier: 'GOLD' }, { id: 'p2', name: 'Accra Cloud', tier: 'SILVER' }] })),
    http.get('/api/v1/partners/deals', () => HttpResponse.json({ data: [deal] })),
    http.get('/api/v1/partners/mdf', () => HttpResponse.json({ data: [{ id: 'm1', title: 'Lagos CIO breakfast', partnerId: 'p1', status: 'SUBMITTED', budget: { amountMinor: '150000000', currencyCode: 'NGN' }, approvedAmount: null, claimAmount: null }] })),
    http.get('/api/v1/partners/lead-rules', () => HttpResponse.json({ data: [{ id: 'r1', name: 'Ghana SMB leads', method: 'round_robin', minTier: 'SILVER', acceptHours: 24, isActive: true, partnerIds: [], maxAttempts: 3, criteria: null, position: 0 }] })),
    http.get('/api/v1/partners/leads', () => HttpResponse.json({ data: [{ id: 'o1', partnerId: 'p2', status: 'ACCEPTED', attempt: 1, dueAt: null, lead: { companyName: 'Tema Movers' } }] })),
    ...extra,
  );
  it('counts what is waiting, lets an admin approve over a conflict, and switches a lead rule off', async () => {
    let decision: unknown;
    let rule: { isActive?: boolean } = {};
    wire([
      http.post('/api/v1/partners/deals/d1/decision', async ({ request }) => { decision = await request.json(); return HttpResponse.json({ data: {} }); }),
      http.put('/api/v1/partners/lead-rules/r1', async ({ request }) => { rule = (await request.json()) as typeof rule; return HttpResponse.json({ data: {} }); }),
    ]);
    renderApp(<PartnersAdminPage />, { msgs });
    expect(await screen.findByText('Zenith Tech Solutions')).toBeInTheDocument();
    expect(screen.getByText('Waiting for review')).toBeInTheDocument();
    expect(screen.getByText('1 deals · 1 funds')).toBeInTheDocument();
    expect(screen.getByText('1 Gold · 1 Silver')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Review Lekki Health' }));
    expect(await screen.findByText(/Open deal Lekki deal \(Proposal\)/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Approve anyway' }));
    await waitFor(() => expect(decision).toMatchObject({ decision: 'approve', overrideConflicts: true }));

    await userEvent.click(screen.getByRole('tab', { name: /Marketing funds/ }));
    expect(await screen.findByText('Lagos CIO breakfast')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('tab', { name: 'Lead distribution' }));
    expect(await screen.findByText('Ghana SMB leads')).toBeInTheDocument();
    expect(screen.getByText(/Offer by Round robin to Silver partners · they have 24 hours to accept/)).toBeInTheDocument();
    expect(screen.getByText(/Tema Movers/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('switch', { name: 'Rule Ghana SMB leads is on' }));
    await waitFor(() => expect(rule.isActive).toBe(false));
  });
});

describe('Payments, Invoices and Marketing settings', () => {
  it('payments: provider cards with fee terms, webhook addresses and the money of today', async () => {
    server.use(
      ...me(['COMMERCE_ADMIN']),
      http.get('/api/v1/payments/providers', () => HttpResponse.json({ data: [{ provider: 'paystack', configured: true, isActive: true, publicKey: 'pk_live_abc123', feePercentBps: 150, feeFlatMinor: '10000', feeCapMinor: '200000' }] })),
      http.get('/api/v1/payments/settlement', () => HttpResponse.json({ data: { bankName: 'GTBank', accountLast4: '4471', payoutTime: '06:00', payoutDays: 'DAILY', timeZone: 'Africa/Lagos' } })),
      http.get('/api/v1/payments/reconciliation', () => HttpResponse.json({ data: { currency: 'NGN', summary: { receivedToday: { amountMinor: '1824000000', count: 3, yesterdayMinor: '0' }, matchedToday: { amountMinor: '1000000', count: 1, invoices: 1 }, needsMatching: { amountMinor: '0', count: 2, oldestAt: null }, refundsMonth: { amountMinor: '0', count: 0 } }, tabs: {}, providers: [], settlement: null, payout: {}, needsMatching: [], matchedToday: [] } })),
    );
    renderApp(<SettingsPaymentsPage />, { msgs });
    expect((await screen.findAllByText(/Settles to GTBank ••••4471/)).length).toBeGreaterThan(0);
    expect(screen.getByText('Test gateway')).toBeInTheDocument();
    expect(screen.getByText('Test mode')).toBeInTheDocument();
    expect(await screen.findByText('2 payments')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy Paystack address' })).toBeInTheDocument();
    expect(screen.getByText('pk_live_••••')).toBeInTheDocument();
  });

  it('invoices: reminder steps are cards titled by when they go out, with a preview and a save bar', async () => {
    let body: { invoiceReminders?: { steps: { offsetDays: number }[] } } = {};
    server.use(
      ...me(['COMMERCE_ADMIN']),
      http.get('/api/v1/commerce/settings', () => HttpResponse.json({ data: { paymentTermsDays: 14, invoiceReminders: { enabled: true, sendHour: 9, steps: [{ id: 'a', offsetDays: -3, channel: 'whatsapp' }, { id: 'b', offsetDays: 0, channel: 'email' }] } } })),
      http.put('/api/v1/commerce/settings', async ({ request }) => { body = (await request.json()) as typeof body; return HttpResponse.json({ data: {} }); }),
    );
    renderApp(<SettingsInvoicesPage />, { msgs });
    expect(await screen.findByText('−3 days')).toBeInTheDocument();
    expect(screen.getByText('Due date')).toBeInTheDocument();
    expect(screen.getByText('Invoice preview')).toBeInTheDocument();
    expect(screen.getByText('Due 14 days after issue')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Net 14', selected: true })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Unsaved changes' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: 'Net 30' }));
    expect(screen.getByText('Due 30 days after issue')).toBeInTheDocument();
    const bar = screen.getByRole('region', { name: 'Unsaved changes' });
    await userEvent.click(within(bar).getByRole('button', { name: 'Discard' }));
    expect(screen.getByRole('tab', { name: 'Net 14', selected: true })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Add a reminder' }));
    await userEvent.click(within(screen.getByRole('region', { name: 'Unsaved changes' })).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(body.invoiceReminders?.steps.map((s) => s.offsetDays)).toEqual([-3, 0, 3]));
  });

  it('marketing: monthly budgets sit in the side column with what has been spent', async () => {
    server.use(
      ...me(['MARKETING_MANAGE']),
      http.get('/api/v1/marketing/settings', () => HttpResponse.json({ data: { defaultFromName: null, defaultFromEmail: null, frequencyCapEnabled: true, frequencyCapMax: 3, windowDays: 7, budgets: { whatsapp: '25000000', sms: null, email: null, events_ads: null }, spentMinor: { whatsapp: '18898000', sms: '0', email: '0', events_ads: '0' }, currencyCode: 'NGN' } })),
    );
    renderApp(<SettingsMarketingPage />, { msgs });
    expect(await screen.findByText(/Monthly budgets ·/)).toBeInTheDocument();
    expect(screen.getByText('of ₦250,000.00')).toBeInTheDocument();
    expect(screen.getByText('₦188,980.00')).toBeInTheDocument();
    expect(screen.getByText('No per-message cost')).toBeInTheDocument();
    expect(screen.getByLabelText('WhatsApp')).toHaveValue('250000');
    expect(screen.queryByText(/not available yet/)).not.toBeInTheDocument();
  });

  it('marketing: blocks whole days and dates and manages the opt-out words', async () => {
    let body: { blockedWeekdays?: number[]; blockedDates?: string[] } = {};
    let added: unknown;
    server.use(
      ...me(['MARKETING_MANAGE']),
      http.get('/api/v1/marketing/settings', () => HttpResponse.json({ data: { blockedWeekdays: [0], blockedDates: [], defaultFromName: null, defaultFromEmail: null, frequencyCapEnabled: true, frequencyCapMax: 3, windowDays: 7, budgets: { whatsapp: null, sms: null, email: null, events_ads: null }, spentMinor: { whatsapp: '0', sms: '0', email: '0', events_ads: '0' }, currencyCode: 'NGN' } })),
      http.put('/api/v1/marketing/settings', async ({ request }) => { body = (await request.json()) as typeof body; return HttpResponse.json({ data: {} }); }),
      http.get('/api/v1/marketing/optouts/keywords', () => HttpResponse.json({ data: { custom: ['kuma'], all: ['stop', 'kuma'] } })),
      http.post('/api/v1/marketing/optouts/keywords', async ({ request }) => { added = await request.json(); return HttpResponse.json({ data: { ok: true } }); }),
    );
    renderApp(<SettingsMarketingPage />, { msgs });
    expect(await screen.findByRole('button', { name: 'Sun', pressed: true })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Sat' }));
    expect(screen.getByRole('button', { name: 'Sat', pressed: true })).toBeInTheDocument();
    expect(await screen.findByText('kuma')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Add a word'), 'enough');
    await userEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(added).toEqual({ keyword: 'enough' }));
    await userEvent.click(within(screen.getByRole('region', { name: 'Unsaved changes' })).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(body.blockedWeekdays).toEqual([0, 6]));
  });

  it('payments: each matching rule is a switch that saves on its own', async () => {
    let put: unknown;
    server.use(
      ...me(['COMMERCE_ADMIN']),
      http.get('*/api/v1/payments/providers', () => HttpResponse.json({ data: [] })),
      http.get('*/api/v1/payments/settlement', () => HttpResponse.json({ data: null })),
      http.get('*/api/v1/payments/reconciliation', () => HttpResponse.json({ data: null })),
      http.get('*/api/v1/payments/matching-rules', () => HttpResponse.json({ data: { matchByLink: true, matchByReference: true, suggestMatches: true, sendReceipts: true } })),
      http.put('*/api/v1/payments/matching-rules', async ({ request }) => { put = await request.json(); return HttpResponse.json({ data: put }); }),
    );
    renderApp(<SettingsPaymentsPage />, { msgs });
    const sw = await screen.findByRole('switch', { name: 'Offer receipts' });
    expect(sw).toBeChecked();
    await userEvent.click(sw);
    await waitFor(() => expect(put).toEqual({ matchByLink: true, matchByReference: true, suggestMatches: true, sendReceipts: false }));
    expect(screen.queryByText(/not available yet/)).not.toBeInTheDocument();
  });
});

const DIR = join(__dirname, '../../../../messages');
type Json = { [k: string]: string | Json };
const load = (loc: string, ns: string): Json => JSON.parse(readFileSync(join(DIR, loc, `${ns}.json`), 'utf8')) as Json;
const flat = (o: Json, p = ''): [string, string][] => Object.entries(o).flatMap(([k, v]) => (typeof v === 'object' ? flat(v, `${p}${k}.`) : [[`${p}${k}`, v] as [string, string]]));
const args = (s: string) => [...s.matchAll(/\{\s*([A-Za-z_]\w*)\s*[,}]/g)].map((m) => m[1]!).filter((a) => !['one', 'other', 'plural'].includes(a)).sort().join(',');

describe.each(['fr', 'pcm'])('%s catalog (W20-G)', (loc) => {
  it('has every English key with the same ICU arguments', () => {
    const en = Object.fromEntries(flat(load('en', 'intg')));
    const tr = Object.fromEntries(flat(load(loc, 'intg')));
    expect(Object.keys(tr).sort()).toEqual(Object.keys(en).sort());
    for (const [k, v] of Object.entries(en)) {
      expect(args(tr[k]!), k).toBe(args(v));
      expect(tr[k]!.trim(), k).not.toBe('');
    }
  });
});

describe('Webhooks: send test event', () => {
  const hook = { id: 'h1', url: 'https://etl.sahel.ng/kasuwa', eventPatterns: ['deal.*'], isActive: true, description: 'Data warehouse sync' };
  const testRow = { id: 't1', isTest: true, eventType: 'webhook.test', status: 'DELIVERED', attempts: 1, createdAt: new Date().toISOString(), log: [{ at: new Date().toISOString(), attempt: 1, status: 200, durationMs: 41 }] };

  it('shows a pending state, then the status and time, and the new test row', async () => {
    let rowsNow: unknown[] = [];
    let release: () => void = () => {};
    server.use(
      http.get('*/api/v1/webhooks', () => list([hook])),
      http.get('*/api/v1/webhooks/h1/deliveries', () => list(rowsNow)),
      http.post('*/api/v1/webhooks/h1/test', async () => { await new Promise<void>((r) => { release = r; }); rowsNow = [testRow]; return HttpResponse.json({ data: { deliveryId: 't1', ok: true, status: 200, durationMs: 41, error: null } }); }),
    );
    renderApp(<WebhooksPage />, { msgs });
    await userEvent.click(await screen.findByRole('button', { name: 'Send test event' }));
    expect(await screen.findByRole('button', { name: 'Sending…' })).toBeDisabled();
    release();
    expect(await screen.findByRole('status')).toHaveTextContent('Test event delivered · HTTP 200 · 41 ms');
    expect(await screen.findByText('webhook.test · 1 attempt')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send test event' })).toBeEnabled();
  });

  it('reports a failure with its status or error', async () => {
    server.use(
      http.get('*/api/v1/webhooks', () => list([hook])),
      http.get('*/api/v1/webhooks/h1/deliveries', () => list([])),
      http.post('*/api/v1/webhooks/h1/test', () => HttpResponse.json({ data: { deliveryId: 't2', ok: false, status: null, durationMs: 12, error: 'ECONNREFUSED' } })),
    );
    renderApp(<WebhooksPage />, { msgs });
    await userEvent.click(await screen.findByRole('button', { name: 'Send test event' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Test event failed · ECONNREFUSED');
  });
});
