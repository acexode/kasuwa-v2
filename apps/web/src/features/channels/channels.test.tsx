import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setAccessToken } from '@/lib/api';
import { server } from '@/test/msw';
import { messages, renderApp } from '@/test/render';
import accounts from '../../../messages/en/accounts.json';
import chan from '../../../messages/en/chan.json';
import channelsMsgs from '../../../messages/en/channels.json';
import routingMsgs from '../../../messages/en/routing.json';
import settingsNav from '../../../messages/en/settingsNav.json';
import telephonyMsgs from '../../../messages/en/telephony.json';
import wsettings from '../../../messages/en/wsettings.json';
import frChan from '../../../messages/fr/chan.json';
import pcmChan from '../../../messages/pcm/chan.json';
import { SendingDomainsPage } from '../settings-accounts/sending-domains-page';
import { CommunicationPage } from '../settings/communication/communication-page';
import { DispositionsPage, groupRows, groupTone, thenOf } from '../telephony/dispositions-page';
import { TelephonyAdminPage } from '../telephony/telephony-admin-page';
import { ChannelsPage, groupTemplates } from './channels-page';
import { ConnectChannelSheet } from './connect-sheet';
import { EmailSettingsPage, EmailTopicsPage, maskEmail } from './email-topics-page';
import { loadOf, parseSkills, RoutingPage } from './routing-page';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/acme/settings/channels', useParams: () => ({ tenant: 'acme' }) };
});

const msgs = { ...messages, accounts, chan, channels: channelsMsgs, routing: routingMsgs, settingsNav, telephony: telephonyMsgs, wsettings };
const json = (data: unknown, status = 200) => HttpResponse.json({ data }, { status });
const base = () => [
  http.post('/api/v1/auth/refresh', () => HttpResponse.json({ accessToken: 'jwt' })),
  http.get('/api/v1/auth/me', () => HttpResponse.json({ data: { user: { id: 'u1', email: 'ada@acme.test', name: 'Ada' }, memberships: [{ memberId: 'm1', status: 'active', tenant: { id: 't1', slug: 'acme', name: 'Acme' } }] } })),
  http.get('/api/v1/me/profile', () => json({ id: 'u1', name: 'Ada', permissionFlags: ['WORKSPACE'], preferences: {} })),
];

beforeEach(() => setAccessToken(null));

const keys = (o: unknown, p = ''): string[] => (o && typeof o === 'object' ? Object.entries(o).flatMap(([k, v]) => keys(v, `${p}${k}.`)) : [p]);

describe('translations', () => {
  it('has the same keys in en, fr and pcm', () => {
    expect(keys(frChan).sort()).toEqual(keys(chan).sort());
    expect(keys(pcmChan).sort()).toEqual(keys(chan).sort());
  });
});

describe('communication overview', () => {
  it('shows each channel with its status and the next step', async () => {
    server.use(...base(),
      http.get('/api/v1/channels/overview', () => json([
        { channel: 'EMAIL', status: 'pending', href: 'settings/communication', items: [{ id: 'd1', name: 'sahel.ng', detail: null, status: 'pending' }] },
        { channel: 'WHATSAPP', status: 'active', href: 'settings/channels', items: [{ id: 'w1', name: 'Support', detail: '+2348000000000', status: 'active' }] },
        { channel: 'SMS', status: 'not_configured', href: 'settings/channels', items: [] },
        { channel: 'WEBCHAT', status: 'not_configured', href: 'settings/channels', items: [] },
        { channel: 'USSD', status: 'not_configured', href: 'chatbots', items: [] },
      ])),
      http.get('/api/v1/channels/accounts', () => json([{ id: 'w1', kind: 'WHATSAPP', provider: 'meta_cloud', name: 'Support', identifier: '123', displayPhone: '+2348000000000', status: 'ACTIVE', qualityRating: 'GREEN', webhookUrl: 'x', credentialKeys: [] }])),
      http.get('/api/v1/channels/templates', () => json([{ id: 't1', channelAccountId: 'w1', name: 'hello', language: 'en', category: 'UTILITY', status: 'APPROVED' }])),
      http.get('/api/v1/channels/summary', () => json({ reachable: 5580, sentThisMonth: { WHATSAPP: 3214 }, lastInbound: {} })),
      http.get('/api/v1/campaigns/sending-health', () => json({ sent: 0, deliveredPct: null, bouncedPct: null, complainedPct: null, bounceLimitPct: 5, complaintLimitPct: 0.3 })),
      http.get('/api/v1/campaigns/suppressions', () => json([{ email: 'a@x.test', reason: 'unsubscribe', created_at: '2026-11-01T00:00:00Z' }])),
      http.get('/api/v1/telephony/connections', () => json([])),
      http.get('/api/v1/telephony/agents', () => json([])),
      http.get('/api/v1/telephony/recording-policies', () => json([])),
    );
    renderApp(<CommunicationPage />, { msgs });
    const wa = await screen.findByTestId('card-WHATSAPP');
    expect(within(wa).getByText('Working')).toBeTruthy();
    expect(within(wa).getByText('GREEN')).toBeTruthy();
    expect(within(wa).getByText('3,214')).toBeTruthy();
    const em = screen.getByTestId('card-EMAIL');
    expect(within(em).getByText('Needs attention')).toBeTruthy();
    expect(within(em).getByRole('link', { name: 'Finish DNS setup' }).getAttribute('href')).toBe('/acme/settings/sending-domains');
    expect(within(screen.getByTestId('card-USSD')).getByText('Not set up')).toBeTruthy();
    expect(screen.getByText('5,580')).toBeTruthy();
    // 1 of 6 channels (WhatsApp) is working.
    expect(screen.getByText('1 of 6')).toBeTruthy();
  });

  it('opens the connect drawer at the right channel from a card', async () => {
    server.use(...base(),
      http.get('/api/v1/channels/overview', () => json([{ channel: 'SMS', status: 'not_configured', href: 'settings/channels', items: [] }])),
      http.get('/api/v1/channels/accounts', () => json([])),
      http.get('/api/v1/channels/templates', () => json([])),
      http.get('/api/v1/channels/summary', () => json({ reachable: 0, sentThisMonth: {}, lastInbound: {} })),
      http.get('/api/v1/channels/providers', () => json([{ kind: 'SMS', provider: 'termii' }, { kind: 'SMS', provider: 'twilio' }])),
      http.get('/api/v1/campaigns/sending-health', () => json({ sent: 0, deliveredPct: null, bouncedPct: null, complainedPct: null, bounceLimitPct: 5, complaintLimitPct: 0.3 })),
      http.get('/api/v1/campaigns/suppressions', () => json([])),
      http.get('/api/v1/telephony/connections', () => json([])),
      http.get('/api/v1/telephony/agents', () => json([])),
      http.get('/api/v1/telephony/recording-policies', () => json([])),
    );
    renderApp(<CommunicationPage />, { msgs });
    await userEvent.click(await within(await screen.findByTestId('card-SMS')).findByRole('button', { name: 'Set up SMS' }));
    expect(await screen.findByText('Step 2 of 3 · SMS')).toBeTruthy();
    expect(await screen.findByRole('radio', { name: /Termii/ })).toBeTruthy();
  });
});

describe('channels page', () => {
  const wa = { id: 'w1', kind: 'WHATSAPP', provider: 'meta_cloud', name: 'Support', identifier: '123', displayPhone: '+2348000000000', status: 'ACTIVE', qualityRating: 'GREEN', webhookUrl: 'https://api.test/hook/abc', credentialKeys: ['accessToken'] };
  const tpl = [
    { id: 't1', channelAccountId: 'w1', name: 'december_prices', language: 'en', category: 'MARKETING', status: 'APPROVED', submitted: true },
    { id: 't2', channelAccountId: 'w1', name: 'december_prices', language: 'pcm', category: 'MARKETING', status: 'APPROVED', submitted: true },
    { id: 't3', channelAccountId: 'w1', name: 'flash_sale', language: 'en', category: 'MARKETING', status: 'REJECTED', submitted: true, reason: 'Promotional content in a utility template' },
    { id: 't4', channelAccountId: 'w1', name: 'welcome', language: 'en', category: 'UTILITY', status: 'PENDING', submitted: false },
  ];
  const handlers = () => [...base(),
    http.get('/api/v1/channels/accounts', () => json([wa])),
    http.get('/api/v1/channels/templates', () => json(tpl)),
    http.get('/api/v1/channels/summary', () => json({ reachable: 0, sentThisMonth: {}, lastInbound: { w1: new Date().toISOString() } })),
    http.get('/api/v1/channels/providers', () => json([{ kind: 'WHATSAPP', provider: 'meta_cloud' }, { kind: 'WHATSAPP', provider: 'fake' }])),
  ];

  it('groups template languages and flags the worst status', () => {
    const g = groupTemplates(tpl as never);
    expect(g.find((x) => x.name === 'december_prices')).toMatchObject({ languages: ['en', 'pcm'], status: 'APPROVED' });
    expect(g.find((x) => x.name === 'flash_sale')).toMatchObject({ status: 'REJECTED', reason: 'Promotional content in a utility template' });
    expect(g.find((x) => x.name === 'welcome')?.unsubmitted).toEqual(['t4']);
  });

  it('lists templates, syncs, and submits one that is not with Meta yet', async () => {
    const calls: string[] = [];
    server.use(...handlers(),
      http.post('/api/v1/channels/accounts/w1/sync-templates', () => { calls.push('sync'); return json({ synced: 2 }); }),
      http.post('/api/v1/channels/templates/t4/submit', () => { calls.push('submit'); return json({}); }),
    );
    renderApp(<ChannelsPage />, { msgs });
    expect(await screen.findByText('december_prices')).toBeTruthy();
    expect(screen.getByText('English, Pidgin')).toBeTruthy();
    expect(screen.getByText('Promotional content in a utility template')).toBeTruthy();
    expect(screen.getByText('In review')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Sync from Meta' }));
    await waitFor(() => expect(calls).toContain('sync'));
    await userEvent.click(screen.getByRole('button', { name: 'Submit to Meta' }));
    await waitFor(() => expect(calls).toContain('submit'));
  });

  it('connects a channel in three steps and posts the credentials', async () => {
    let body: unknown;
    server.use(...handlers(), http.post('/api/v1/channels/accounts', async ({ request }) => { body = await request.json(); return json({ ...wa, id: 'w2' }, 201); }));
    renderApp(<ChannelsPage />, { msgs });
    await userEvent.click((await screen.findAllByRole('button', { name: 'Connect a channel' }))[0]!);
    expect(await screen.findByText('Step 1 of 3 · WhatsApp')).toBeTruthy();
    await userEvent.click(screen.getByRole('radio', { name: 'WhatsApp' }));
    expect(await screen.findByRole('radio', { name: /WhatsApp Business Cloud API/ })).toBeTruthy();
    expect(screen.queryByText(/Test driver/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Continue with Facebook' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await userEvent.type(screen.getByLabelText('Name'), 'Sales line');
    await userEvent.type(screen.getByLabelText('Access token'), 'tok');
    await userEvent.click(screen.getByRole('button', { name: 'Connect' }));
    await waitFor(() => expect(body).toMatchObject({ kind: 'WHATSAPP', provider: 'meta_cloud', name: 'Sales line', credentials: { accessToken: 'tok' } }));
  });

  it('shows the webhook address in the connection settings', async () => {
    server.use(...handlers());
    renderApp(<ChannelsPage />, { msgs });
    await userEvent.click(await screen.findByRole('button', { name: 'Settings' }));
    expect(await screen.findByText('https://api.test/hook/abc')).toBeTruthy();
    expect(screen.getByText('Access token')).toBeTruthy();
  });
});

describe('email and sending domains', () => {
  const domain = {
    id: 'd1', domain: 'sahel.ng', status: 'pending', last_checked_at: null,
    records: [
      { type: 'TXT', host: 'kasuwa._domainkey.sahel.ng', value: 'v=DKIM1; k=rsa; p=AAA', purpose: 'dkim', verified: true },
      { type: 'TXT', host: 'bounce.sahel.ng', value: 'v=spf1 include:mail.kasuwa.app ~all', purpose: 'spf', verified: false },
    ],
  };
  const common = () => [...base(),
    http.get('/api/v1/sending-domains', () => json([domain])),
    http.get('/api/v1/campaigns/topics', () => json([])),
    http.get('/api/v1/campaigns/suppressions', () => json([])),
    http.get('/api/v1/campaigns/sending-health', () => json({ sent: 1000, deliveredPct: 98.6, bouncedPct: 0.8, complainedPct: 0.02, bounceLimitPct: 5, complaintLimitPct: 0.3 })),
  ];

  it('lists the DNS records with their state and rechecks on demand', async () => {
    let verified = false;
    server.use(...common(), http.post('/api/v1/sending-domains/d1/verify', () => { verified = true; return json(domain); }));
    renderApp(<SendingDomainsPage />, { msgs });
    expect(await screen.findByText('1 of 2 records found')).toBeTruthy();
    expect(screen.getByText('kasuwa._domainkey.sahel.ng')).toBeTruthy();
    expect(screen.getByText('Found')).toBeTruthy();
    expect(screen.getByText('Not found')).toBeTruthy();
    expect(screen.getByText('98.6%')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Email these steps to IT' }).getAttribute('href')).toContain('mailto:');
    await userEvent.click(screen.getByRole('button', { name: 'Check now' }));
    await waitFor(() => expect(verified).toBe(true));
  });

  it('adds a domain', async () => {
    let body: unknown;
    server.use(...common(), http.post('/api/v1/sending-domains', async ({ request }) => { body = await request.json(); return json(domain, 201); }));
    renderApp(<SendingDomainsPage />, { msgs });
    await userEvent.type(await screen.findByLabelText('Domain'), 'mail.example.com');
    await userEvent.click(screen.getByRole('button', { name: 'Add domain' }));
    await waitFor(() => expect(body).toEqual({ domain: 'mail.example.com' }));
  });

  it('saves the default sender, reply-to and tracking', async () => {
    let body: unknown;
    server.use(...common(),
      http.get('/api/v1/email/sending-settings', () => json({ defaultFromName: null, defaultFromEmail: null, replyTo: null, trackOpens: true, trackClicks: true })),
      http.put('/api/v1/email/sending-settings', async ({ request }) => { body = await request.json(); return json({}); }));
    renderApp(<EmailSettingsPage />, { msgs });
    await userEvent.type(await screen.findByLabelText('Sender address'), 'hello@sahel.ng');
    await userEvent.type(screen.getByLabelText('Reply-to address'), 'help@sahel.ng');
    await userEvent.click(screen.getByRole('switch', { name: 'Track opens' }));
    await userEvent.click(within(screen.getByRole('region', { name: 'Unsaved changes' })).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(body).toEqual({ defaultFromName: null, defaultFromEmail: 'hello@sahel.ng', replyTo: 'help@sahel.ng', trackOpens: false, trackClicks: true }));
  });

  it('Facebook sign-in explains what to configure when Meta is not set up', async () => {
    server.use(...common(),
      http.get('/api/v1/channels/accounts', () => json([])),
      http.get('/api/v1/channels/providers', () => json([{ kind: 'WHATSAPP', provider: 'meta_cloud' }])),
      http.get('/api/v1/channels/meta/oauth/status', () => json({ configured: false, needs: ['META_APP_ID', 'META_APP_SECRET'] })));
    renderApp(<ConnectChannelSheet open onOpenChange={() => undefined} initialKind="WHATSAPP" />, { msgs });
    expect(await screen.findByText(/An administrator needs to set META_APP_ID, META_APP_SECRET/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Continue with Facebook' })).toBeDisabled();
  });
});

describe('email topics and suppression', () => {
  const topics = [
    { id: 't1', name: 'Offers and promotions', description: 'Discounts', alwaysSent: false, subscribed: 3804, optedOut: 19 },
    { id: 't2', name: 'Billing and account', description: null, alwaysSent: true, subscribed: 5812, optedOut: 0 },
  ];
  const common = () => [...base(),
    http.get('/api/v1/sending-domains', () => json([])),
    http.get('/api/v1/campaigns/topics', () => json(topics)),
    http.get('/api/v1/campaigns/suppressions', () => json([
      { email: 'adaeze@gmail.com', reason: 'unsubscribe', created_at: '2026-11-27T00:00:00Z' },
      { email: 'procurement@ekobottling.ng', reason: 'bounce', created_at: '2026-11-24T00:00:00Z' },
    ])),
  ];

  it('masks the address of people who unsubscribed or complained, but not bounces', () => {
    expect(maskEmail('adaeze@gmail.com')).toBe('ad••••@gmail.com');
  });

  it('shows counts per topic, the type of each, and the suppression list', async () => {
    server.use(...common());
    renderApp(<EmailTopicsPage />, { msgs });
    expect(await screen.findByText('3,804')).toBeTruthy();
    expect(screen.getAllByText('Always sent').length).toBeGreaterThan(0);
    expect(screen.getByText('Can opt out')).toBeTruthy();
    expect(screen.getByText('ad••••@gmail.com')).toBeTruthy();
    expect(screen.getByText('procurement@ekobottling.ng')).toBeTruthy();
    expect(screen.getByText('Footer link')).toBeTruthy();
    expect(screen.getByText('Suppression list · 2')).toBeTruthy();
    expect(screen.getByText('Choose what Acme emails you about')).toBeTruthy();
  });

  it('creates a topic that is always sent', async () => {
    let body: unknown;
    server.use(...common(), http.post('/api/v1/campaigns/topics', async ({ request }) => { body = await request.json(); return json({ id: 't3' }, 201); }));
    renderApp(<EmailTopicsPage />, { msgs });
    await userEvent.click(await screen.findByRole('button', { name: 'New topic' }));
    await userEvent.type(await screen.findByLabelText('Name'), 'Receipts');
    await userEvent.click(screen.getByRole('switch', { name: 'Always sent' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(body).toEqual({ name: 'Receipts', alwaysSent: true }));
  });

  it('adds an address to the suppression list', async () => {
    let body: unknown;
    server.use(...common(), http.post('/api/v1/campaigns/suppressions', async ({ request }) => { body = await request.json(); return json({}, 201); }));
    renderApp(<EmailTopicsPage />, { msgs });
    await userEvent.click(await screen.findByRole('button', { name: 'Add address' }));
    await userEvent.type(await screen.findByLabelText('Email address'), 'spam@x.test');
    await userEvent.click(screen.getAllByRole('button', { name: 'Add address' }).at(-1)!);
    await waitFor(() => expect(body).toEqual({ email: 'spam@x.test' }));
  });
});

describe('telephony', () => {
  const conn = { id: 'c1', provider: 'dialler', name: 'Kasuwa Voice', active: true, isDefault: true, hasApiToken: true, webhookPath: '/api/v1/telephony/webhooks/t1/c1', config: { enforceConsent: false } };
  const handlers = (extra: ReturnType<typeof http.get>[] = []) => [...base(),
    http.get('/api/v1/telephony/connections', () => json([conn])),
    http.get('/api/v1/telephony/agents', () => json([
      { externalAgentId: 'aisha', provider: 'dialler', memberId: 'm1', state: 'ON_CALL' },
      { externalAgentId: 'zainab', provider: 'dialler', memberId: null, state: 'AVAILABLE' },
    ])),
    http.get('/api/v1/routing/agents', () => json([{ memberId: 'm1', name: 'Aisha Hassan', presence: 'ONLINE', skills: [], capacity: {}, openConversations: 0 }])),
    http.get('/api/v1/telephony/recording-policies', () => json([{ id: 'p1', programmeId: null, retentionDays: 180, legalHold: false }])),
    ...extra,
  ];

  it('shows the connection, the agents and their state', async () => {
    server.use(...handlers());
    renderApp(<TelephonyAdminPage />, { msgs });
    expect(await screen.findByText('Kasuwa Voice')).toBeTruthy();
    expect(screen.getByText('/api/v1/telephony/webhooks/t1/c1')).toBeTruthy();
    expect(await screen.findByText('1 of 2 platform agents are linked to a Kasuwa member, so screen-pops reach the right person')).toBeTruthy();
    expect(screen.getByText('On a call')).toBeTruthy();
    expect(screen.getByText('aisha')).toBeTruthy();
  });

  it('saves a changed retention period and the consent check together', async () => {
    let policy: unknown;
    let patched: unknown;
    server.use(...handlers([
      http.put('/api/v1/telephony/recording-policies', async ({ request }) => { policy = await request.json(); return json({}); }),
      http.patch('/api/v1/telephony/connections/c1', async ({ request }) => { patched = await request.json(); return json(conn); }),
    ]));
    renderApp(<TelephonyAdminPage />, { msgs });
    await userEvent.click(await screen.findByRole('tab', { name: '90 days' }));
    await userEvent.click(screen.getByRole('switch', { name: 'Check consent before every call' }));
    await userEvent.click(await screen.findByRole('button', { name: /^Save/ }));
    await waitFor(() => expect(policy).toEqual({ retentionDays: 90, legalHold: false }));
    await waitFor(() => expect(patched).toEqual({ config: { enforceConsent: true } }));
  });

  it('shows the webhook secret once after creating a connection', async () => {
    server.use(...handlers([http.post('/api/v1/telephony/connections', () => json({ ...conn, id: 'c2', webhookSecret: 'S3CRET-VALUE', webhookPath: '/api/v1/telephony/webhooks/t1/c2' }, 201))]));
    renderApp(<TelephonyAdminPage />, { msgs });
    await userEvent.click(await screen.findByRole('button', { name: 'New connection' }));
    await userEvent.type(await screen.findByLabelText('Name'), 'Second');
    await userEvent.click(screen.getByRole('button', { name: 'Create connection' }));
    expect((await screen.findByTestId('webhook-secret')).textContent).toBe('S3CRET-VALUE');
  });
});

describe('routing and queues', () => {
  const queue = { id: 'q1', name: 'Billing', mode: 'PULL', requiredSkills: ['Billing'], channels: ['WHATSAPP'], firstResponseMinutes: 5, nextResponseMinutes: null, overflowAfterMinutes: null, memberIds: ['m1'], waiting: 9 };
  const agent = { memberId: 'm1', name: 'Aisha Hassan', presence: 'ONLINE', skills: ['Billing'], capacity: { WHATSAPP: 5 }, openConversations: 4 };
  const handlers = () => [...base(),
    http.get('/api/v1/routing/queues', () => json([queue])),
    http.get('/api/v1/routing/agents', () => json([agent, { ...agent, memberId: 'm2', name: 'Bisi Akande', presence: 'OFFLINE', skills: [], capacity: {}, openConversations: 0 }])),
  ];

  it('computes agent load and parses skills', () => {
    expect(loadOf(agent as never)).toMatchObject({ open: 4, cap: 5, pct: 80 });
    expect(parseSkills('ha, loans, ha,')).toEqual(['ha', 'loans']);
  });

  it('lists queues with who gets the work, and warns about waiting conversations', async () => {
    server.use(...handlers());
    renderApp(<RoutingPage />, { msgs });
    const row = (await screen.findAllByRole('row')).find((r) => within(r).queryByText('Pull · agents take'));
    expect(row).toBeTruthy();
    expect(within(row!).getByText('9')).toBeTruthy();
    expect(within(row!).getByText('target 5 min')).toBeTruthy();
    expect(screen.getByText(/Billing has 9 conversations waiting/)).toBeTruthy();
    expect(screen.getByText('4 of 5')).toBeTruthy();
    await userEvent.type(screen.getByLabelText('Find an agent'), 'bisi');
    expect(screen.getByText('1 of 2 shown')).toBeTruthy();
  });

  it('creates a queue with skills, channels and members', async () => {
    let body: unknown;
    server.use(...handlers(), http.post('/api/v1/routing/queues', async ({ request }) => { body = await request.json(); return json({ id: 'q2' }, 201); }));
    renderApp(<RoutingPage />, { msgs });
    await userEvent.click(await screen.findByRole('button', { name: 'Add a queue' }));
    await userEvent.type(await screen.findByLabelText('Name'), 'Sales');
    await userEvent.type(screen.getByLabelText('Skills'), 'ha, loans');
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('checkbox', { name: 'WhatsApp' }));
    await userEvent.click(screen.getByRole('checkbox', { name: /Aisha Hassan/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Create queue' }));
    await waitFor(() => expect(body).toMatchObject({ name: 'Sales', mode: 'PUSH', requiredSkills: ['ha', 'loans'], channels: ['WHATSAPP'], memberIds: ['m1'] }));
  });
});

describe('call outcomes', () => {
  const tree = {
    id: 'tr1', name: 'Support calls', campaign: null,
    nodes: [
      { id: 'n1', code: 'RES', label: 'Resolved on the call', wrapupSeconds: 30, requiredFields: [], mapping: [], callback: false, externalCode: null, category: 'Connected', position: 0, children: [] },
      { id: 'n2', code: 'CB', label: 'Call back later', wrapupSeconds: 30, requiredFields: ['callbackTime'], mapping: [], callback: true, externalCode: null, category: 'Connected', position: 1, children: [] },
      { id: 'n3', code: 'DNC', label: 'Asked not to be called', wrapupSeconds: 0, requiredFields: [], mapping: [{ target: 'person', field: 'doNotCall', value: 'true' }], callback: false, externalCode: null, category: 'Do not contact', position: 2, children: [] },
    ],
  };
  const handlers = () => [...base(),
    http.get('/api/v1/dispositions/trees', () => json([{ id: 'tr1', name: 'Support calls', campaign: null, nodeCount: 3 }])),
    http.get('/api/v1/dispositions/trees/tr1', () => json(tree)),
  ];

  it('groups outcomes by category and describes what follows', () => {
    const g = groupRows([{ category: 'Connected' }, { category: 'Not connected' }, { category: 'Connected' }]);
    expect(g).toEqual([{ category: 'Connected', idx: [0, 2] }, { category: 'Not connected', idx: [1] }]);
    expect(groupTone('Connected')).toBe('ok');
    expect(groupTone('Not connected')).toBeNull();
    expect(groupTone('Do not contact')).toBe('bad');
    expect(thenOf({ callback: true, mapping: 'person.status=Customer' } as never, 'Schedules a callback')).toBe('Schedules a callback · person.status = Customer');
  });

  it('lists outcomes under their groups and saves a reorder as a whole list', async () => {
    let put: { nodes: { code: string; position: number }[] } | undefined;
    server.use(...handlers(), http.put('/api/v1/dispositions/trees/tr1/nodes', async ({ request }) => { put = (await request.json()) as never; return json({}); }));
    renderApp(<DispositionsPage />, { msgs });
    expect((await screen.findAllByText('Resolved on the call')).length).toBeGreaterThan(0);
    expect(screen.getByText('Do not contact')).toBeTruthy();
    expect(screen.getByText('How did the call end?')).toBeTruthy();
    const row = screen.getAllByRole('row').find((r) => within(r).queryByText('Call back later'))!;
    await userEvent.click(within(row).getByRole('button', { name: 'Outcome actions' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Move up' }));
    await userEvent.click(await screen.findByRole('button', { name: /^Save/ }));
    await waitFor(() => expect(put?.nodes.map((n) => n.code)).toEqual(['CB', 'RES', 'DNC']));
  });

  it('adds an outcome through the drawer', async () => {
    let put: { nodes: { code: string; label: string; category: string | null }[] } | undefined;
    server.use(...handlers(), http.put('/api/v1/dispositions/trees/tr1/nodes', async ({ request }) => { put = (await request.json()) as never; return json({}); }));
    renderApp(<DispositionsPage />, { msgs });
    await userEvent.click(await screen.findByRole('button', { name: 'Add outcome' }));
    await userEvent.type(await screen.findByLabelText('Code'), 'BSY');
    await userEvent.type(screen.getByLabelText('Label'), 'Busy');
    await userEvent.type(screen.getByLabelText('Category'), 'Not connected');
    await userEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await userEvent.click(await screen.findByRole('button', { name: /^Save/ }));
    await waitFor(() => expect(put?.nodes.at(-1)).toMatchObject({ code: 'BSY', label: 'Busy', category: 'Not connected' }));
  });
});
