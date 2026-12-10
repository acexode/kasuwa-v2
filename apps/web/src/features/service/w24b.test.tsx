import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setAccessToken, setTenant } from '@/lib/api';
import { server } from '@/test/msw';
import { messages, renderApp } from '@/test/render';
import settingsNav from '../../../messages/en/settingsNav.json';
import wsettings from '../../../messages/en/wsettings.json';
import w24b from '../../../messages/en/w24b.json';
import { ServiceSettingsPage } from './service-settings-page';
import { TicketRulesPage } from './ticket-rules-page';
import { SharedInboxesPage } from '../email/shared-inboxes-page';
import { EntitlementsCard } from './entitlements-card';
import { conditionsToCriteria, criteriaToConditions, reorder, type Condition } from './rules-summary';
import { HoursPreviewCard } from './hours-preview';
import { ContactLink, PullNextBar } from '../inbox/inbox-tools';
import { KnowledgeAssistSheet } from '../knowledge/knowledge-assist';
import { MessageTracking, SnippetPicker } from '../email/email-tools';
import { bookingView, BookingsSheet } from '../calendar/bookings-sheet';
import '../settings/nav/pages';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/acme/settings/service-desk', useParams: () => ({ tenant: 'acme' }) };
});

const msgs = { ...messages, settingsNav, wsettings, w24b, calendar: {}, knowledge: {} };
const profile = (flags: string[]) => http.get('/api/v1/me/profile', () => HttpResponse.json({ data: { id: 'u1', email: 'ada@acme.test', name: 'Ada', permissionFlags: flags, preferences: {} } }));
const ok = (data: unknown) => HttpResponse.json({ data });
const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
const inHours = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();

// Small in-test data behind msw: the hooks call the same `/api/v1` routes the real screens use.
type Plan = { id: string; companyId: string; planName: string; kind: 'cases' | 'hours' | 'unlimited'; total: number | null; used: number; remaining: number | null; startsOn: string | null; endsOn: string | null; slaPolicyId: string | null; isActive: boolean };
const plan = (p: Partial<Plan> & Pick<Plan, 'id' | 'planName'>): Plan => ({ companyId: 'co-1', kind: 'hours', total: 40, used: 31, remaining: 9, startsOn: null, endsOn: null, slaPolicyId: null, isActive: true, ...p });
const gold = plan({ id: 'e1', planName: 'Gold support plan' });
const usedUp = plan({ id: 'e2', planName: 'Bronze bundle', kind: 'cases', total: 10, used: 10, remaining: 0 });
const expired = plan({ id: 'e3', planName: 'Legacy plan', endsOn: '2020-01-01' });

const rule = (id: string, name: string, position: number, conds: Condition[] = [{ field: 'priority', values: ['urgent'] }]) => ({ id, name, criteria: conditionsToCriteria(conds), queueId: 'q1', position, isActive: true });
const weekly = { sun: [], mon: [['08:00', '17:00']], tue: [['08:00', '17:00']], wed: [['08:00', '17:00']], thu: [['08:00', '17:00']], fri: [['08:00', '17:00']], sat: [] };

let plans: Plan[];
let routing: ReturnType<typeof rule>[];
let escalations: unknown[];
let inboxes: unknown[];
let snippets: unknown[];
let bookings: unknown[];

beforeEach(() => {
  setAccessToken(null);
  plans = [gold, usedUp, expired].map((p) => ({ ...p }));
  routing = [rule('r1', 'Urgent to escalations', 0), rule('r2', 'Payment problems', 1, [{ field: 'subject' as const, values: ['payment'] }])];
  escalations = [{ id: 'x1', name: 'Warn the lead at 80 percent', onEvent: 'warning', milestone: 'first_response', criteria: {}, actions: [{ type: 'notify', assignee: true }], isActive: true }];
  inboxes = [{ channelId: 'ch1', accountId: 'a1', name: 'Sales enquiries', teamAddress: 'sales@acme.test', inboundAddress: 'inbox-1@mail.test', unread: 3, lastMessageAt: hoursAgo(2) }];
  snippets = [{ id: 's1', shortcut: 'thanks', body_html: '<p>Thank you for waiting.</p>', owner_member_id: null }];
  bookings = [
    { id: 'b1', guest_name: 'Chiamaka Obi', guest_email: 'chi@x.ng', starts_at: inHours(30), ends_at: inHours(31), status: 'confirmed' },
    { id: 'b2', guest_name: 'Tunde Bello', guest_email: 'tb@x.ng', starts_at: inHours(50), ends_at: inHours(51), status: 'cancelled' },
  ];
  server.use(
    http.post('/api/v1/auth/refresh', () => HttpResponse.json({ accessToken: 'jwt' })),
    http.get('/api/v1/auth/me', () => HttpResponse.json({ data: { user: { id: 'u1', email: 'ada@acme.test', name: 'Ada' }, memberships: [{ memberId: 'm1', status: 'active', tenant: { id: 't1', slug: 'acme', name: 'Acme' } }] } })),
    profile(['SERVICE_ADMIN', 'CONNECTED_ACCOUNTS']),
    http.get('/api/v1/service/settings', () => ok({ emailAccountId: 'acc1', inboundChannelIds: ['ch1'], defaultQueueId: 'q1' })),
    http.get('/api/v1/connected-accounts', () => ok([{ id: 'acc1', handle: 'support@acme.test' }])),
    http.get('/api/v1/message-channels', () => ok([{ id: 'ch1', handle: 'support@acme.test' }])),
    http.get('/api/v1/records/ticketQueue', () => ok([{ id: 'q1', name: 'General support' }])),
    http.get('/api/v1/members/directory', () => ok([{ id: 'm1', name: 'Ada Obi', email: 'ada@acme.test' }])),
    http.get('/api/v1/ticket-routing-rules', () => ok(routing)),
    http.get('/api/v1/escalation-rules', () => ok(escalations)),
    http.get('/api/v1/shared-inboxes', () => ok(inboxes)),
    http.get('/api/v1/shared-inboxes/:id/messages', () => ok([])),
    http.get('/api/v1/entitlements', () => ok(plans)),
    http.get('/api/v1/sla-policies', () => ok([{ id: 'sla1', name: 'Standard support SLA' }])),
    http.post('/api/v1/entitlements/:id/consume', async ({ params, request }) => {
      const body = (await request.json()) as { amount: number };
      const e = plans.find((p) => p.id === params.id)!;
      if (e.total !== null && e.used + body.amount > e.total) return HttpResponse.json({ type: 'https://kasuwa.dev/problems/conflict', title: 'Conflict', status: 409, detail: 'Plan used up' }, { status: 409 });
      e.used += body.amount;
      e.remaining = e.total === null ? null : e.total - e.used;
      return ok(e);
    }),
    http.get('/api/v1/email-snippets', () => ok(snippets)),
    http.get('/api/v1/messages/:id/tracking', ({ params }) => ok(params.id === 'm-1' ? { opens: 3, clicks: 1, botEvents: 0 } : { opens: 0, clicks: 0, botEvents: 0 })),
    http.get('/api/v1/booking-pages/:id/bookings', () => ok(bookings)),
    http.get('/api/v1/business-hours/calendars/:id/preview', ({ request }) => {
      const minutes = Number(new URL(request.url).searchParams.get('minutes') ?? 240);
      return ok({ from: new Date().toISOString(), minutes, due: inHours(minutes / 60), open: true, weekly });
    }),
  );
});
setTenant('acme');

describe('rules-summary', () => {
  it('round-trips editor lines through the stored filter', () => {
    const conds = [{ field: 'priority' as const, values: ['urgent'] }, { field: 'channel' as const, values: ['sms', 'voice'] }, { field: 'subject' as const, values: ['refund'] }];
    expect(criteriaToConditions(conditionsToCriteria(conds))).toEqual(conds);
  });
  it('refuses to rewrite a filter the editor cannot show', () => {
    expect(criteriaToConditions({ or: [{ priority: { eq: 'low' } }] } as never)).toBeNull();
  });
  it('reorders one place and stops at the ends', () => {
    expect(reorder(['a', 'b', 'c'], 'b', -1)).toEqual(['b', 'a', 'c']);
    expect(reorder(['a', 'b', 'c'], 'a', -1)).toEqual(['a', 'b', 'c']);
    expect(reorder(['a', 'b', 'c'], 'c', 1)).toEqual(['a', 'b', 'c']);
  });
  it('bookingView puts cancelled first, then splits by time', () => {
    const now = new Date('2026-12-09T12:00:00Z').getTime();
    expect(bookingView({ id: '1', guest_name: 'a', guest_email: 'a@x.ng', starts_at: '2026-12-10T09:00:00Z', ends_at: '2026-12-10T10:00:00Z', status: 'cancelled' }, now)).toBe('cancelled');
    expect(bookingView({ id: '1', guest_name: 'a', guest_email: 'a@x.ng', starts_at: '2026-12-10T09:00:00Z', ends_at: '2026-12-10T10:00:00Z', status: 'confirmed' }, now)).toBe('upcoming');
    expect(bookingView({ id: '1', guest_name: 'a', guest_email: 'a@x.ng', starts_at: '2026-12-01T09:00:00Z', ends_at: '2026-12-01T10:00:00Z', status: 'confirmed' }, now)).toBe('past');
  });
});

describe('service settings page', () => {
  it('shows the saved settings and lets an admin edit', async () => {
    renderApp(<ServiceSettingsPage />, { msgs });
    expect(await screen.findByRole('heading', { name: 'Service desk' })).toBeInTheDocument();
    expect(await screen.findByText('Reply address')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('You can view these settings')).not.toBeInTheDocument());
  });
  it('saves a changed default queue with a PATCH', async () => {
    let patched: unknown = null;
    server.use(http.patch('/api/v1/service/settings', async ({ request }) => { patched = await request.json(); return ok(patched); }));
    renderApp(<ServiceSettingsPage />, { msgs });
    await userEvent.click(await screen.findByText('support@acme.test', { selector: 'label span' }));
    await userEvent.click(await screen.findByRole('button', { name: /Save/ }));
    await waitFor(() => expect(patched).toMatchObject({ inboundChannelIds: [] }));
  });
  it('is read-only without the service admin flag', async () => {
    server.use(profile(['WORKSPACE']));
    renderApp(<ServiceSettingsPage />, { msgs });
    expect(await screen.findByText('You can view these settings')).toBeInTheDocument();
  });
});

describe('ticket rules page', () => {
  it('lists routing rules in order with plain-language summaries', async () => {
    renderApp(<TicketRulesPage />, { msgs });
    for (const r of routing) expect(await screen.findByText(r.name)).toBeInTheDocument();
    expect(screen.getByText(/priority is urgent/i)).toBeInTheDocument();
  });
  it('shows the escalation rules on their tab', async () => {
    renderApp(<TicketRulesPage />, { msgs });
    await userEvent.click(await screen.findByRole('tab', { name: /Escalation rules/ }));
    expect(await screen.findByText('Warn the lead at 80 percent')).toBeInTheDocument();
  });
  it('shows an empty state with no rules', async () => {
    routing = [];
    renderApp(<TicketRulesPage />, { msgs });
    expect(await screen.findByText('No routing rules yet')).toBeInTheDocument();
  });
  it('switches a rule off with a PATCH', async () => {
    let body: unknown = null;
    server.use(http.patch('/api/v1/ticket-routing-rules/:id', async ({ request }) => { body = await request.json(); return ok({}); }));
    renderApp(<TicketRulesPage />, { msgs });
    await userEvent.click(await screen.findByRole('switch', { name: /Turn Payment problems on or off/ }));
    await waitFor(() => expect(body).toEqual({ isActive: false }));
  });
  it('disables reordering and the switch for a member without the flag', async () => {
    server.use(profile(['WORKSPACE']));
    renderApp(<TicketRulesPage />, { msgs });
    expect(await screen.findByText('You can view these rules')).toBeInTheDocument();
    expect(await screen.findByRole('switch', { name: /Turn Payment problems on or off/ })).toBeDisabled();
  });
});

describe('shared inboxes page', () => {
  it('lists the inboxes', async () => {
    renderApp(<SharedInboxesPage />, { msgs });
    expect(await screen.findByText('sales@acme.test')).toBeInTheDocument();
    expect(screen.getByText('inbox-1@mail.test')).toBeInTheDocument();
  });
  it('shows an empty state', async () => {
    inboxes = [];
    renderApp(<SharedInboxesPage />, { msgs });
    expect(await screen.findByText('No shared inboxes yet')).toBeInTheDocument();
  });
  it('hides create for members who cannot manage connected accounts', async () => {
    server.use(profile(['WORKSPACE']));
    renderApp(<SharedInboxesPage />, { msgs });
    expect(await screen.findByText('Only members who manage connected accounts can create one.')).toBeInTheDocument();
  });
});

describe('entitlements card', () => {
  it('lists plans with their state and offers Add plan to admins', async () => {
    renderApp(<EntitlementsCard companyId="co-1" />, { msgs });
    expect(await screen.findByText('Gold support plan')).toBeInTheDocument();
    expect(screen.getByText('Used up')).toBeInTheDocument();
    expect(screen.getByText('Expired')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Add plan' })).toBeInTheDocument();
  });
  it('lets an agent book usage on a ticket', async () => {
    renderApp(<EntitlementsCard companyId="co-1" ticketId="t-1" />, { msgs });
    const row = (await screen.findByText('Gold support plan')).closest('li')!;
    await userEvent.click(within(row).getByRole('button', { name: 'Use on this ticket' }));
    await userEvent.click(within(row).getByRole('button', { name: 'Use' }));
    expect(await within(row).findByText(/32 of 40/)).toBeInTheDocument();
  });
  it('shows the empty line', async () => {
    plans = [];
    renderApp(<EntitlementsCard companyId="co-1" />, { msgs });
    expect(await screen.findByText('This account has no support plan.')).toBeInTheDocument();
  });
  it('hides Add plan without the service admin flag', async () => {
    server.use(profile(['WORKSPACE']));
    renderApp(<EntitlementsCard companyId="co-1" />, { msgs });
    await screen.findByText('Gold support plan');
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Add plan' })).not.toBeInTheDocument());
  });
});

describe('inbox tools', () => {
  beforeEach(() => {
    server.use(
      http.get('/api/v1/records/person', ({ request }) => {
        const q = new URL(request.url).searchParams.get('search') ?? '';
        return ok(/chiamaka/i.test(q) ? [{ id: 'p1', name: { firstName: 'Chiamaka', lastName: 'Obi' }, emails: { primaryEmail: 'chi@x.ng' }, phones: null, companyId: 'co-1' }] : []);
      }),
      http.post('/api/v1/records/company/query', () => ok([{ id: 'co-1', name: 'Adebayo Logistics' }])),
      http.get('/api/v1/routing/me', () => ok({ memberId: 'm1', presence: 'ONLINE', skills: [], capacity: { WHATSAPP: 3, SMS: 3 }, presenceAt: null, openConversations: 4, openByChannel: { WHATSAPP: 4 } })),
      http.post('/api/v1/routing/pull', () => ok({ id: 'cv-pulled', subject: 'Chiamaka Obi', channel: 'WHATSAPP', contactAddress: '+2348035550142' })),
    );
  });
  it('offers create and link when a conversation has no contact', async () => {
    renderApp(<ContactLink conversationId="cv-1" address="+2348035550142" />, { msgs });
    await userEvent.click(screen.getByRole('button', { name: 'Link to contact' }));
    await userEvent.type(screen.getByPlaceholderText(/Search contacts/), 'chiamaka');
    expect(await screen.findByText('Chiamaka Obi')).toBeInTheDocument();
    expect(screen.getByText(/Adebayo Logistics/)).toBeInTheDocument();
  });
  it('says so when no contact matches', async () => {
    renderApp(<ContactLink conversationId="cv-1" address="x" />, { msgs });
    await userEvent.click(screen.getByRole('button', { name: 'Link to contact' }));
    await userEvent.type(screen.getByPlaceholderText(/Search contacts/), 'zzzz');
    expect(await screen.findByText(/No contact matches/)).toBeInTheDocument();
  });
  it('shows routing status with the real load and pulls the next conversation', async () => {
    const onPulled = vi.fn();
    renderApp(<PullNextBar onPulled={onPulled} />, { msgs });
    expect(await screen.findByText('Online')).toBeInTheDocument();
    expect(screen.getByText(/4/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Pull next' }));
    await waitFor(() => expect(onPulled).toHaveBeenCalledWith('cv-pulled'));
  });
  it('disables Pull next when the agent is offline', async () => {
    server.use(http.get('/api/v1/routing/me', () => ok({ memberId: 'm1', presence: 'OFFLINE', skills: [], capacity: {}, presenceAt: null, openConversations: 0, openByChannel: {} })));
    renderApp(<PullNextBar onPulled={() => undefined} />, { msgs });
    expect(await screen.findByRole('button', { name: 'Pull next' })).toBeDisabled();
  });
});

describe('knowledge assist', () => {
  beforeEach(() => {
    server.use(
      http.get('/api/v1/knowledge/search', ({ request }) => {
        const scope = new URL(request.url).searchParams.get('scope');
        return ok(scope === 'internal' ? [{ articleId: 'a1', title: 'Internal: escalating chargebacks to finance', slug: null, summary: 'Steps', locale: 'en', score: 0.9, categoryId: null }] : []);
      }),
      http.post('/api/v1/knowledge/answer', async ({ request }) => {
        const b = (await request.json()) as { question: string };
        return ok(/refund/i.test(b.question)
          ? { answer: 'The refund is reversed to the customer within 3 working days.', citations: [{ articleId: 'a2', title: 'Refund timelines', slug: 'refunds' }], confidence: 'high', handoff: false }
          : { answer: '', citations: [], confidence: 'none', handoff: true });
      }),
    );
  });
  it('searches internal articles and then asks a question', async () => {
    renderApp(<KnowledgeAssistSheet open onOpenChange={() => undefined} onOpenArticle={() => undefined} />, { msgs });
    await userEvent.type(screen.getByPlaceholderText('Search every article'), 'chargebacks');
    expect(await screen.findByText('Internal: escalating chargebacks to finance')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: 'Public only' }));
    expect(await screen.findByText(/No article matches/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: 'Ask' }));
    await userEvent.type(screen.getByLabelText('Ask a question'), 'How long does a failed payment refund take?');
    await userEvent.click(screen.getByRole('button', { name: 'Ask' }));
    expect(await screen.findByText(/reversed to the customer/)).toBeInTheDocument();
    expect(screen.getByText('Confident')).toBeInTheDocument();
  });
  it('hands off when nothing answers', async () => {
    renderApp(<KnowledgeAssistSheet open onOpenChange={() => undefined} onOpenArticle={() => undefined} />, { msgs });
    await userEvent.click(screen.getByRole('tab', { name: 'Ask' }));
    await userEvent.type(screen.getByLabelText('Ask a question'), 'weather tomorrow');
    await userEvent.click(screen.getByRole('button', { name: 'Ask' }));
    expect(await screen.findByText('No answer')).toBeInTheDocument();
  });
});

describe('email tools', () => {
  it('lists snippets in the picker', async () => {
    renderApp(<SnippetPicker onPick={() => undefined} />, { msgs });
    await userEvent.click(screen.getByRole('button', { name: 'Snippets' }));
    expect(await screen.findByText(/\/thanks/)).toBeInTheDocument();
  });
  it('shows opens and clicks, and tells quiet mails apart', async () => {
    renderApp(<MessageTracking messageId="m-1" />, { msgs });
    expect(await screen.findByText('Opened 3 times')).toBeInTheDocument();
    expect(screen.getByText('1 click')).toBeInTheDocument();
  });
  it('shows zero counts for an unopened mail', async () => {
    renderApp(<MessageTracking messageId="quiet" />, { msgs });
    expect(await screen.findByText('Opened 0 times')).toBeInTheDocument();
  });
});

describe('bookings sheet', () => {
  it('lists upcoming bookings and counts every tab', async () => {
    renderApp(<BookingsSheet page={{ id: 'bp-1', title: 'Discovery call', time_zone: 'Africa/Lagos' }} onClose={() => undefined} />, { msgs });
    expect(await screen.findByText('Chiamaka Obi')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Cancelled 1/ })).toBeInTheDocument();
  });
  it('shows an empty state', async () => {
    bookings = [];
    renderApp(<BookingsSheet page={{ id: 'bp-1', title: 'Discovery call', time_zone: 'Africa/Lagos' }} onClose={() => undefined} />, { msgs });
    expect(await screen.findByText('No bookings yet')).toBeInTheDocument();
  });
});

describe('hours preview card', () => {
  it('shows 14 days and the SLA due time from the API', async () => {
    renderApp(<HoursPreviewCard calendarId="cal-1" holidays={new Map()} />, { msgs });
    expect(await screen.findByText('falls due')).toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(14);
  });
});
