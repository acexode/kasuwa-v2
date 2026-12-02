import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import mktA from '../../../messages/en/mktA.json';
import mktB from '../../../messages/en/mktB.json';
import mktD from '../../../messages/en/mktD.json';
import { setTenant } from '@/lib/api';
import { search } from '@/test/navigation-mock';
import { server } from '@/test/msw';
import { messages, renderApp } from '@/test/render';
import { BroadcastComposerPage, toHtml } from './broadcast-composer-page';
import { BroadcastResultsPage } from './broadcast-results-page';
import { EventPage } from './event-page';
import { SettingsMarketingPage } from './settings-marketing-page';
import intg from '../../../messages/en/intg.json';
import wsettings from '../../../messages/en/wsettings.json';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/acme/marketing/broadcasts/new', useParams: () => ({ tenant: 'acme' }) };
});

const msgs = { ...messages, mktA, mktB, mktD, intg, wsettings };
const noRefresh = http.post('/api/v1/auth/refresh', () => new HttpResponse(null, { status: 401 }));
/** Signed in as an admin of Acme, with the given permission flags and profile phone. */
const authed = (flags: string[], phone: string | null = '+2348012345678') => [
  http.post('/api/v1/auth/refresh', () => HttpResponse.json({ accessToken: 'jwt' })),
  http.get('/api/v1/auth/me', () => HttpResponse.json({ data: { user: { id: 'u1', email: 'ada@acme.test', name: 'Ada' }, memberships: [{ memberId: 'm1', status: 'active', tenant: { id: 't1', slug: 'acme', name: 'Acme' } }] } })),
  http.get('/api/v1/me/profile', () => HttpResponse.json({ data: { id: 'u1', email: 'ada@acme.test', name: 'Ada', phone, permissionFlags: flags, preferences: {} } })),
];

beforeEach(() => {
  setTenant('acme');
  for (const k of [...search.keys()]) search.delete(k);
});

describe('catalogs (mktD)', () => {
  const root = join(__dirname, '../../../messages');
  type Json = { [k: string]: string | Json };
  const load = (loc: string, file: string): Json => JSON.parse(readFileSync(join(root, loc, `${file}.json`), 'utf8')) as Json;
  const flat = (o: Json, p = ''): [string, string][] => Object.entries(o).flatMap(([k, v]) => (typeof v === 'object' ? flat(v, `${p}${k}.`) : [[`${p}${k}`, v] as [string, string]]));
  const args = (s: string) => [...s.matchAll(/\{\s*([A-Za-z_]\w*)\s*[,}]/g)].map((m) => m[1]!).filter((a) => !['one', 'other', 'plural'].includes(a)).sort().join(',');

  it.each([['fr', 'mktD'], ['pcm', 'mktD'], ['fr', 'mktA'], ['pcm', 'mktA'], ['fr', 'mktB'], ['pcm', 'mktB']])('%s %s has every English key with the same ICU arguments', (loc, file) => {
    const en = Object.fromEntries(flat(load('en', file)));
    const tr = Object.fromEntries(flat(load(loc, file)));
    expect(Object.keys(tr).sort()).toEqual(Object.keys(en).sort());
    for (const [k, v] of Object.entries(en)) {
      expect(args(tr[k]!), `${loc}/${file}/${k}`).toBe(args(v));
      expect(tr[k]!.trim()).not.toBe('');
    }
  });
});

describe('Settings → Marketing', () => {
  const settings = { frequencyCapEnabled: true, frequencyCapMax: 3, windowDays: 7, currencyCode: 'NGN', budgets: { whatsapp: '120000000', sms: null, email: null, events_ads: null }, spentMinor: { whatsapp: '40800000', sms: '0', email: '0', events_ads: '250000' } };

  it('shows the cap and the budgets with this month’s spend, and saves in minor units', async () => {
    let saved: unknown;
    server.use(...authed(['MARKETING_MANAGE']), http.get('/api/v1/marketing/settings', () => HttpResponse.json({ data: settings })), http.put('/api/v1/marketing/settings', async ({ request }) => { saved = await request.json(); return HttpResponse.json({ data: settings }); }));
    const user = userEvent.setup();
    renderApp(<SettingsMarketingPage />, { msgs });
    const cap = await screen.findByLabelText('Messages per person');
    expect(cap).toHaveValue('3');
    expect(screen.getByText('in any rolling 7 days')).toBeInTheDocument();
    expect(screen.getByLabelText('WhatsApp')).toHaveValue('1200000');
    expect(screen.getByText(/₦408,000\.00 spent this month/)).toBeInTheDocument();
    expect(screen.getByText(/Invoices, payment reminders, tickets and notifications never count/)).toBeInTheDocument();

    await user.clear(cap);
    await user.type(cap, '5');
    await user.type(screen.getByLabelText('SMS'), '50000');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(saved).toEqual({ frequencyCapEnabled: true, frequencyCapMax: 5, budgets: { whatsapp: '120000000', sms: '5000000', email: null, events_ads: null }, defaultFromName: null, defaultFromEmail: null, blockedWeekdays: [], blockedDates: [] }));
  });

  it('refuses a cap outside 1 to 50 and lets an admin switch the cap off', async () => {
    server.use(...authed(['MARKETING_MANAGE']), http.get('/api/v1/marketing/settings', () => HttpResponse.json({ data: settings })));
    const user = userEvent.setup();
    renderApp(<SettingsMarketingPage />, { msgs });
    const cap = await screen.findByLabelText('Messages per person');
    await user.clear(cap);
    expect(screen.getByText('Enter a number from 1 to 50')).toBeInTheDocument();
    await user.type(cap, '2');
    await user.click(screen.getByRole('switch', { name: 'Frequency cap on' }));
    expect(screen.queryByLabelText('Messages per person')).not.toBeInTheDocument();
    expect(screen.getByText(/The cap is off/)).toBeInTheDocument();
  });

  it('is for marketing admins only', async () => {
    server.use(...authed([]));
    renderApp(<SettingsMarketingPage />, { msgs });
    expect(await screen.findByText('Only marketing admins can change these settings.')).toBeInTheDocument();
  });
});

describe('broadcast composer', () => {
  const est = (over: Partial<Record<string, unknown>> = {}) => ({ recipients: 6930, inSegment: 8412, excluded: { dnd: 31, frequency_cap: 147 }, messageParts: 1, currencyCode: 'NGN', totalMinor: '41260000', breakdown: [{ callingCode: '234', recipients: 6930, unitMinor: 5954 }], fxMissing: false, approximate: true,
    frequencyCap: { enabled: true, max: 2 }, budget: { channel: 'sms', currencyCode: 'NGN', budgetMinor: 120000000, spentMinor: 0, thisSendMinor: 41260000, leftMinor: 78740000, usedPercent: 34, over: false }, ...over });
  const common = (bodies: { saved: unknown[]; start: unknown[]; test: unknown[] }, estimate = est()) => [
    http.get('/api/v1/marketing/status', () => HttpResponse.json({ data: { consentConfigured: true, channelsConfigured: true } })),
    http.get('/api/v1/records/segment', () => HttpResponse.json({ data: [{ id: 'seg1', name: 'Lagos retailers', objectType: 'person', memberCount: 8412 }] })),
    http.get('/api/v1/channels/templates', () => HttpResponse.json({ data: [] })),
    http.get('/api/v1/consent/quiet-hours', () => HttpResponse.json({ data: { window: { start: '20:00', end: '08:00', timeZone: 'Africa/Lagos' } } })),
    http.get('/api/v1/segments/seg1/members', () => HttpResponse.json({ data: [{ recordId: 'p1' }] })),
    http.get('/api/v1/records/person/p1', () => HttpResponse.json({ data: { id: 'p1', name: { firstName: 'Ngozi', lastName: 'Okonkwo' } } })),
    http.get('/api/v1/marketing/events/ev1/detail', () => HttpResponse.json({ data: { event: { name: 'Lagos CX meetup' } } })),
    http.post('/api/v1/marketing/broadcasts', async ({ request }) => { bodies.saved.push(await request.json()); return HttpResponse.json({ data: { id: 'b1' } }, { status: 201 }); }),
    http.patch('/api/v1/marketing/broadcasts/b1', async ({ request }) => { bodies.saved.push(await request.json()); return HttpResponse.json({ data: { id: 'b1' } }); }),
    http.get('/api/v1/marketing/broadcasts/b1/estimate', () => HttpResponse.json({ data: estimate })),
    http.post('/api/v1/marketing/broadcasts/b1/start', async ({ request }) => { bodies.start.push(await request.json()); return HttpResponse.json({ data: { status: 'sending' } }, { status: 201 }); }),
    http.post('/api/v1/marketing/test-send', async ({ request }) => { bodies.test.push(await request.json()); return HttpResponse.json({ data: { to: '+234…78' } }, { status: 201 }); }),
  ];
  const fresh = () => ({ saved: [] as unknown[], start: [] as unknown[], test: [] as unknown[] });

  it('opens with an event audience, shows the frequency cap and the budget lines, and keeps tests out of the way', async () => {
    const b = fresh();
    server.use(...common(b), ...authed(['MARKETING_SEND']));
    search.set('channel', 'sms'); search.set('optin', '1'); search.set('event', 'ev1'); search.set('status', 'checked_in'); search.set('step', 'review');
    renderApp(<BroadcastComposerPage />, { msgs });
    const aside = await screen.findByRole('complementary', { name: 'Before you send' });
    expect(await within(aside).findByText('Hit the frequency cap')).toBeInTheDocument();
    expect(within(aside).getByText('147')).toBeInTheDocument();
    expect(within(aside).getByText('Frequency cap applied')).toBeInTheDocument();
    expect(within(aside).getByText('147 people already had 2 marketing messages this week')).toBeInTheDocument();
    expect(within(aside).getByText('Budget')).toBeInTheDocument();
    expect(within(aside).getByText(/This send ₦412,600\.00 · ₦787,400\.00 left this month/)).toBeInTheDocument();
    expect(within(aside).getByText(/Uses 34% of \w+’s ₦1,200,000\.00 SMS budget/)).toBeInTheDocument();
    expect(within(aside).getByText('Attendees of Lagos CX meetup')).toBeInTheDocument();
    // the event's people were chosen, not a segment
    expect(b.saved[0]).toMatchObject({ channel: 'sms', segmentId: null, eventAudience: { eventId: 'ev1', status: 'checked_in' }, bestTime: false });

    const user = userEvent.setup();
    await user.click(within(aside).getByRole('button', { name: 'Send now' }));
    await waitFor(() => expect(b.start).toEqual([{}]));
    expect(b.test).toEqual([]);
  });

  it('warns before going over the budget and sends anyway when confirmed', async () => {
    const b = fresh();
    server.use(...common(b, est({ budget: { channel: 'sms', currencyCode: 'NGN', budgetMinor: 30000000, spentMinor: 0, thisSendMinor: 41260000, leftMinor: 0, usedPercent: 138, over: true } })), ...authed(['MARKETING_SEND']));
    search.set('channel', 'sms'); search.set('optin', '1'); search.set('segment', 'seg1'); search.set('step', 'review');
    renderApp(<BroadcastComposerPage />, { msgs });
    const aside = await screen.findByRole('complementary', { name: 'Before you send' });
    expect(await within(aside).findByText('Goes over this month’s SMS budget. You can still send.')).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(within(aside).getByRole('button', { name: 'Send now' }));
    expect(await screen.findByText('This send goes over budget')).toBeInTheDocument();
    expect(b.start).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Send anyway' }));
    await waitFor(() => expect(b.start).toEqual([{ overBudgetConfirmed: true }]));
  });

  it('sends a test to the member’s own phone, or asks for a phone number first', async () => {
    const b = fresh();
    server.use(...common(b), ...authed(['MARKETING_SEND'], null));
    search.set('channel', 'sms'); search.set('optin', '1'); search.set('segment', 'seg1'); search.set('step', 'review');
    const { unmount } = renderApp(<BroadcastComposerPage />, { msgs });
    const user = userEvent.setup();
    const button = await screen.findByRole('button', { name: 'Send a test to my phone' });
    await waitFor(() => expect(button).toBeEnabled());
    await user.click(button);
    expect(await screen.findByText('Add your phone number to get test messages')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Add your number' })).toHaveAttribute('href', '/acme/settings/profile#phone');
    expect(b.test).toEqual([]);
    unmount();

    server.resetHandlers();
    const c = fresh();
    server.use(...common(c), ...authed(['MARKETING_SEND']));
    renderApp(<BroadcastComposerPage />, { msgs });
    const again = await screen.findByRole('button', { name: 'Send a test to my phone' });
    await waitFor(() => expect(again).toBeEnabled());
    await user.click(again);
    await waitFor(() => expect(c.test).toHaveLength(1));
    expect(c.test[0]).toMatchObject({ channel: 'sms', text: expect.stringContaining('Reply STOP') as string, personId: 'p1' });
  });

  it('turns on best time per person and saves it with the broadcast', async () => {
    const b = fresh();
    server.use(...common(b), ...authed(['MARKETING_SEND']));
    search.set('channel', 'sms'); search.set('optin', '1'); search.set('segment', 'seg1'); search.set('step', 'review');
    renderApp(<BroadcastComposerPage />, { msgs });
    const user = userEvent.setup();
    const choice = await screen.findByRole('button', { name: /Best time per person/ });
    expect(choice).toHaveAttribute('aria-pressed', 'false');
    await user.click(choice);
    expect(choice).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText(/Always within 24 hours, and quiet hours still apply/)).toBeInTheDocument();
    await waitFor(() => expect(b.saved.some((x) => (x as { bestTime: boolean }).bestTime === true)).toBe(true));
  });

  it('offers Email next to WhatsApp and SMS, and saves the subject and a tracked-link body', async () => {
    const b = fresh();
    server.use(...common(b, est({ totalMinor: '0', approximate: false, budget: null, excluded: {} })), ...authed(['MARKETING_SEND']));
    search.set('channel', 'email'); search.set('segment', 'seg1'); search.set('step', 'message');
    renderApp(<BroadcastComposerPage />, { msgs });
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Subject'), 'December offers');
    await user.type(screen.getByLabelText(/^Email text/), 'Hello {{{{person.name.firstName|there}} see https://kasuwa.test/offer');
    await waitFor(() => expect(b.saved.length).toBeGreaterThan(0), { timeout: 4000 });
    const last = b.saved.at(-1) as { channel: string; template: { subject: string; html: string } };
    expect(last.channel).toBe('email');
    expect(last.template.subject).toBe('December offers');
    expect(last.template.html).toContain('<a href="https://kasuwa.test/offer">');
    expect(screen.queryByRole('button', { name: /Send a test/ })).not.toBeInTheDocument();
  });

  it('turns plain email text into paragraphs, escaped, with links that can be tracked', () => {
    expect(toHtml('Hi <b>\n\nSee https://a.test/x?y=1&z=2 now')).toBe('<p>Hi &lt;b&gt;</p><p>See <a href="https://a.test/x?y=1&amp;z=2">https://a.test/x?y=1&amp;z=2</a> now</p>');
  });
});

describe('broadcast results for email', () => {
  it('says "Opened the link", not "Read", and adds Clicked', async () => {
    server.use(noRefresh, http.get('/api/v1/marketing/broadcasts/b1/results', () => HttpResponse.json({ data: {
      id: 'b1', name: 'Newsletter', channel: 'email', status: 'sent', scheduledAt: '2026-12-01T09:00:00Z', completedAt: null, templateName: null, segmentName: 'All', funnel: { recipients: 100, sent: 98, delivered: 96, read: 40, clicked: 12, replied: 3, optedOut: 1, failed: 2, skipped: 0 },
      cost: { chargedMinor: null, unitMinor: null, currencyCode: 'NGN' }, notDelivered: [], latestReplies: [] } })));
    renderApp(<BroadcastResultsPage id="b1" />, { msgs });
    expect(await screen.findByText('Opened the link')).toBeInTheDocument();
    expect(screen.getByText('Clicked')).toBeInTheDocument();
    expect(screen.queryByText('Read')).not.toBeInTheDocument();
    expect(screen.getByText('Replied')).toBeInTheDocument();
    expect(screen.queryByText('Cost and return')).not.toBeInTheDocument();
  });
});

describe('event page', () => {
  const detail = { event: { id: 'e1', name: 'Lagos CX meetup', kind: 'in_person', status: 'open', startsAt: '2099-12-04T15:00:00Z', endsAt: '2099-12-04T18:00:00Z', place: 'The Zone', capacity: 200, host: 'Ngozi Eze', closesAt: null },
    totals: { registered: 142, confirmed: 118, waitlist: 0, total: 142, pipelineMinor: '0', pipelineAccounts: 0, currencyCode: 'NGN' }, reminders: [], sources: [] };

  it('lists the cost lines with a total, adds one in whole currency units, and message attendees opens the composer with the audience', async () => {
    let posted: unknown;
    let lines = [{ id: 'c1', label: 'Venue', note: 'Hall hire', amountMinor: '15000000', currency: 'NGN' }, { id: 'c2', label: 'Catering', note: null, amountMinor: '8000000', currency: 'NGN' }];
    server.use(noRefresh,
      http.get('/api/v1/marketing/events/e1/detail', () => HttpResponse.json({ data: detail })),
      http.get('/api/v1/marketing/events/e1/attendees', () => HttpResponse.json({ data: [] })),
      http.get('/api/v1/marketing/events/e1/costs', () => HttpResponse.json({ data: { lines, totalMinor: '23000000', currencyCode: 'NGN' } })),
      http.post('/api/v1/marketing/events/e1/costs', async ({ request }) => { posted = await request.json(); lines = [...lines, { id: 'c3', label: 'Ads', note: 'Radio', amountMinor: '1250050', currency: 'NGN' }]; return HttpResponse.json({ data: { id: 'c3' } }, { status: 201 }); }),
    );
    renderApp(<EventPage id="e1" />, { msgs });
    const card = (await screen.findByRole('region', { name: 'Cost' }));
    expect(within(card).getByText('Venue')).toBeInTheDocument();
    expect(within(card).getByText('Hall hire')).toBeInTheDocument();
    expect(within(card).getByText('₦150,000.00')).toBeInTheDocument();
    expect(within(card).getByText('₦230,000.00')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Message attendees/ })).toHaveAttribute('href', '/acme/marketing/broadcasts/new?event=e1&status=confirmed');

    const user = userEvent.setup();
    await user.click(within(card).getByRole('button', { name: 'Add a cost' }));
    await user.type(await screen.findByLabelText('What was it for'), 'Ads');
    await user.type(screen.getByLabelText('Amount (NGN)'), '12,500.50');
    await user.type(screen.getByLabelText('Note'), 'Radio');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(posted).toEqual({ label: 'Ads', note: 'Radio', amountMinor: '1250050' }));
  });
});
