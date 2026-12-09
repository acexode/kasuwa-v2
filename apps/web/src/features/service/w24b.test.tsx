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
import { conditionsToCriteria, criteriaToConditions, reorder } from './rules-summary';
import { previewFor } from './use-hours-preview';
import { HoursPreviewCard } from './hours-preview';
import { ContactLink, PullNextBar } from '../inbox/inbox-tools';
import { KnowledgeAssistSheet } from '../knowledge/knowledge-assist';
import { MessageTracking, SnippetPicker } from '../email/email-tools';
import { bookingView, BookingsSheet } from '../calendar/bookings-sheet';
import { ROUTING_RULES_FIXTURE, ESCALATION_RULES_FIXTURE } from './ticket-rules.fixtures';
import { SHARED_INBOXES_FIXTURE } from '../email/shared-inboxes.fixtures';
import { ENTITLEMENTS_FIXTURE } from './entitlements.fixtures';
import { BOOKINGS_FIXTURE } from '../calendar/calendar-tools.fixtures';
import { EMAIL_SNIPPETS_FIXTURE } from '../email/email-tools.fixtures';
import '../settings/nav/pages';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/acme/settings/service-desk', useParams: () => ({ tenant: 'acme' }) };
});

const msgs = { ...messages, settingsNav, wsettings, w24b, calendar: {}, knowledge: {} };
const profile = (flags: string[]) => http.get('/api/v1/me/profile', () => HttpResponse.json({ data: { id: 'u1', email: 'ada@acme.test', name: 'Ada', permissionFlags: flags, preferences: {} } }));
beforeEach(() => {
  setAccessToken(null);
  server.use(
    http.post('/api/v1/auth/refresh', () => HttpResponse.json({ accessToken: 'jwt' })),
    http.get('/api/v1/auth/me', () => HttpResponse.json({ data: { user: { id: 'u1', email: 'ada@acme.test', name: 'Ada' }, memberships: [{ memberId: 'm1', status: 'active', tenant: { id: 't1', slug: 'acme', name: 'Acme' } }] } })),
    profile(['SERVICE_ADMIN', 'CONNECTED_ACCOUNTS']),
  );
});
setTenant('acme');

/** Fixtures are the hooks' starting state; emptying one for a test gives the empty state without touching the hook. */
function emptied<T>(arr: T[]) {
  const saved = arr.splice(0, arr.length);
  return () => { arr.push(...saved); };
}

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
});

describe('hours preview maths', () => {
  const weekly = { mon: [['08:00', '17:00']], tue: [['08:00', '17:00']], wed: [], thu: [], fri: [], sat: [], sun: [] } as Record<string, [string, string][]>;
  it('rolls a due time past closing into the next opening day', () => {
    const from = new Date(2026, 11, 7, 16, 0); // Monday 16:00
    const p = previewFor(weekly, 120, from);
    const due = new Date(p.due);
    expect(p.open).toBe(true);
    expect(due.getDay()).toBe(2);
    expect(due.getHours()).toBe(9);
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
    expect(screen.getByText('Reply address')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('You can view these settings')).not.toBeInTheDocument());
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
    for (const r of ROUTING_RULES_FIXTURE) expect(await screen.findByText(r.name)).toBeInTheDocument();
    expect(screen.getByText(/priority is urgent/i)).toBeInTheDocument();
  });
  it('shows the escalation rules on their tab', async () => {
    renderApp(<TicketRulesPage />, { msgs });
    await userEvent.click(await screen.findByRole('tab', { name: /Escalation rules/ }));
    expect(await screen.findByText(ESCALATION_RULES_FIXTURE[0]!.name)).toBeInTheDocument();
  });
  it('shows an empty state with no rules', async () => {
    const restore = emptied(ROUTING_RULES_FIXTURE);
    try {
      renderApp(<TicketRulesPage />, { msgs });
      expect(await screen.findByText('No routing rules yet')).toBeInTheDocument();
    } finally { restore(); }
  });
  it('disables reordering and the switch for a member without the flag', async () => {
    server.use(profile(['WORKSPACE']));
    renderApp(<TicketRulesPage />, { msgs });
    expect(await screen.findByText('You can view these rules')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: /Turn Payment problems on or off/ })).toBeDisabled();
  });
});

describe('shared inboxes page', () => {
  it('lists the inboxes', async () => {
    renderApp(<SharedInboxesPage />, { msgs });
    for (const i of SHARED_INBOXES_FIXTURE) expect(await screen.findByText(i.teamAddress)).toBeInTheDocument();
  });
  it('shows an empty state', async () => {
    const restore = emptied(SHARED_INBOXES_FIXTURE);
    try {
      renderApp(<SharedInboxesPage />, { msgs });
      expect(await screen.findByText('No shared inboxes yet')).toBeInTheDocument();
    } finally { restore(); }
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
    const restore = emptied(ENTITLEMENTS_FIXTURE);
    try {
      renderApp(<EntitlementsCard companyId="co-1" />, { msgs });
      expect(await screen.findByText('This account has no support plan.')).toBeInTheDocument();
    } finally { restore(); }
  });
  it('hides Add plan without the service admin flag', async () => {
    server.use(profile(['WORKSPACE']));
    renderApp(<EntitlementsCard companyId="co-1" />, { msgs });
    await screen.findByText('Gold support plan');
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Add plan' })).not.toBeInTheDocument());
  });
});

describe('inbox tools', () => {
  it('offers create and link when a conversation has no contact', async () => {
    renderApp(<ContactLink conversationId="cv-1" address="+2348035550142" />, { msgs });
    await userEvent.click(screen.getByRole('button', { name: 'Link to contact' }));
    await userEvent.type(screen.getByPlaceholderText(/Search contacts/), 'chiamaka');
    expect(await screen.findByText('Chiamaka Obi')).toBeInTheDocument();
  });
  it('says so when no contact matches', async () => {
    renderApp(<ContactLink conversationId="cv-1" address="x" />, { msgs });
    await userEvent.click(screen.getByRole('button', { name: 'Link to contact' }));
    await userEvent.type(screen.getByPlaceholderText(/Search contacts/), 'zzzz');
    expect(await screen.findByText(/No contact matches/)).toBeInTheDocument();
  });
  it('shows routing status and pulls the next conversation', async () => {
    const onPulled = vi.fn();
    renderApp(<PullNextBar openCount={3} onPulled={onPulled} />, { msgs });
    expect(screen.getByText('Online')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Pull next' }));
    await waitFor(() => expect(onPulled).toHaveBeenCalledWith('cv-pulled'));
  });
});

describe('knowledge assist', () => {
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
    expect(await screen.findByText(new RegExp(`/${EMAIL_SNIPPETS_FIXTURE[0]!.shortcut}`))).toBeInTheDocument();
  });
  it('shows opens and clicks, and tells quiet mails apart', async () => {
    renderApp(<MessageTracking messageId="m-1" />, { msgs });
    expect(screen.getByText('Opened 3 times')).toBeInTheDocument();
    expect(screen.getByText('1 click')).toBeInTheDocument();
  });
  it('shows zero counts for an unopened mail', () => {
    renderApp(<MessageTracking messageId="quiet" />, { msgs });
    expect(screen.getByText('Opened 0 times')).toBeInTheDocument();
  });
});

describe('bookings sheet', () => {
  it('lists upcoming bookings and counts every tab', async () => {
    renderApp(<BookingsSheet page={{ id: 'bp-1', title: 'Discovery call', time_zone: 'Africa/Lagos' }} onClose={() => undefined} />, { msgs });
    expect(await screen.findByText('Chiamaka Obi')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Cancelled 1/ })).toBeInTheDocument();
  });
  it('shows an empty state', async () => {
    const restore = emptied(BOOKINGS_FIXTURE);
    try {
      renderApp(<BookingsSheet page={{ id: 'bp-1', title: 'Discovery call', time_zone: 'Africa/Lagos' }} onClose={() => undefined} />, { msgs });
      expect(await screen.findByText('No bookings yet')).toBeInTheDocument();
    } finally { restore(); }
  });
});

describe('hours preview card', () => {
  it('shows 14 days and the SLA due time', () => {
    renderApp(<HoursPreviewCard calendarId="cal-1" holidays={new Map()} />, { msgs });
    expect(screen.getAllByRole('listitem')).toHaveLength(14);
    expect(screen.getByText('falls due')).toBeInTheDocument();
  });
});
