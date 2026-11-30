import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import accounts from '../../../messages/en/accounts.json';
import calendar from '../../../messages/en/calendar.json';
import campaigns from '../../../messages/en/campaigns.json';
import email from '../../../messages/en/email.json';
import wsettings from '../../../messages/en/wsettings.json';
import { setTenant } from '@/lib/api';
import { renderApp, messages } from '@/test/render';
import { server } from '@/test/msw';
import { AccountsPage } from '../settings-accounts/accounts-page';
import { UnsubscribePage } from '../campaigns/unsubscribe-page';
import { PublicBooking } from '../calendar/public-booking';
import { EmailWidget } from './email-widget';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/', useParams: () => ({}) };
});

beforeEach(() => {
  server.use(http.post('/api/v1/auth/refresh', () => new HttpResponse(null, { status: 401 })));
});

const msgs = { ...messages, accounts, calendar, campaigns, email, wsettings };
setTenant('acme');

describe('email widget', () => {
  it('shows full messages and hides content for restricted visibility', async () => {
    server.use(
      http.get('/api/v1/records/person/p1/messages', () =>
        HttpResponse.json({ data: [
          { id: 'm1', threadId: 't', sentAt: new Date().toISOString(), from: 'ada@acme.com', direction: 'incoming', isRead: true, hasAttachments: false, visibility: 'share_everything', subject: 'Plan', bodyText: 'Hello body', participants: [{ role: 'to', email: 'me@x.com', displayName: null }] },
          { id: 'm2', threadId: 't2', sentAt: new Date().toISOString(), from: 'bob@acme.com', direction: 'outgoing', isRead: true, hasAttachments: false, visibility: 'metadata', participants: [] },
        ] }),
      ),
    );
    renderApp(<EmailWidget object="person" recordId="p1" />, { msgs });
    expect(await screen.findByText('Plan')).toBeInTheDocument();
    expect(screen.getByText('(subject hidden)')).toBeInTheDocument();
    await userEvent.click(screen.getByText('Plan'));
    expect(await screen.findByText('Hello body')).toBeInTheDocument();
    await userEvent.click(screen.getByText('(subject hidden)'));
    expect(await screen.findByText(/Only the date and participants/)).toBeInTheDocument();
  });
});

describe('accounts settings', () => {
  it('lists accounts with channel settings and tests an IMAP connection', async () => {
    server.use(
      http.get('/api/v1/connected-accounts', () => HttpResponse.json({ data: [{ id: 'a1', provider: 'imap_smtp_caldav', handle: 'me@my.io', scope: 'user', auth_failed_at: null }] })),
      http.get('/api/v1/message-channels', () => HttpResponse.json({ data: [{ id: 'c1', connected_account_id: 'a1', handle: 'me@my.io', visibility: 'subject', contact_auto_creation: 'sent', exclude_non_professional: true, exclude_groups: true, exclude_bulk: true, folder_policy: 'all', writeback_enabled: true, is_sync_enabled: true, sync_stage: 'idle', sync_error: null, last_synced_at: null }] })),
      http.get('/api/v1/email-blocklist', () => HttpResponse.json({ data: [{ id: 'b1', kind: 'domain', value: 'spam.com' }] })),
      http.post('/api/v1/connected-accounts/imap/test', () => HttpResponse.json({ data: { ok: true, folders: 3 } })),
    );
    renderApp(<AccountsPage />, { msgs });
    expect(await screen.findByText('me@my.io')).toBeInTheDocument();
    expect(screen.getByText('Up to date')).toBeInTheDocument();
    expect(screen.getByText('spam.com')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Other email/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Test connection' }));
    expect(await screen.findByText(/Found 3 folders/)).toBeInTheDocument();
  });
});

describe('public pages', () => {
  it('unsubscribe page toggles a topic', async () => {
    let subscribed = true;
    server.use(
      http.get('/api/v1/public/unsubscribe/tok', () => HttpResponse.json({ data: { email: 'a@b.com', suppressed: false, topics: [{ id: 't1', name: 'Newsletter', description: null, subscribed }] } })),
      http.post('/api/v1/public/unsubscribe/tok', () => {
        subscribed = false;
        return HttpResponse.json({ data: { email: 'a@b.com', suppressed: false, topics: [{ id: 't1', name: 'Newsletter', description: null, subscribed }] } });
      }),
    );
    renderApp(<UnsubscribePage token="tok" />, { msgs });
    const sw = await screen.findByRole('switch', { name: 'Newsletter' });
    expect(sw).toBeChecked();
    await userEvent.click(sw);
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Newsletter' })).not.toBeChecked());
  });

  it('booking page shows slots and confirms a booking; a taken slot shows an error', async () => {
    const start = new Date(Date.now() + 86400000).toISOString();
    let taken = false;
    server.use(
      http.get('/api/v1/public/booking/acme/intro', () => HttpResponse.json({ data: { title: 'Intro call', description: null, durationMinutes: 30, timeZone: 'UTC' } })),
      http.get('/api/v1/public/booking/acme/intro/slots', () => HttpResponse.json({ data: [{ start, end: start }] })),
      http.post('/api/v1/public/booking/acme/intro/book', () => (taken ? HttpResponse.json({ title: 'Conflict', status: 409 }, { status: 409 }) : HttpResponse.json({ data: { bookingId: 'b' } }, { status: 201 }))),
    );
    renderApp(<PublicBooking tenant="acme" slug="intro" />, { msgs });
    await screen.findAllByText('Intro call');
    // date, then time, then the details form
    const pickSlot = async () => {
      if (!screen.queryByLabelText('Available times')) await userEvent.click(await screen.findByRole('button', { name: String(new Date(start).getDate()) }));
      await userEvent.click(within(screen.getByLabelText('Available times')).getAllByRole('button')[0]!);
      await userEvent.click(await screen.findByRole('button', { name: /Continue with/ }));
    };
    await pickSlot();
    await userEvent.type(screen.getByLabelText('Your name'), 'Grace');
    await userEvent.type(screen.getByLabelText('Your email'), 'g@navy.org');
    taken = true;
    await userEvent.click(screen.getByRole('button', { name: 'Confirm booking' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/just taken/);
    taken = false;
    await pickSlot();
    await userEvent.type(screen.getByLabelText('Your name'), 'Grace');
    await userEvent.type(screen.getByLabelText('Your email'), 'g@navy.org');
    await userEvent.click(screen.getByRole('button', { name: 'Confirm booking' }));
    expect(await screen.findByRole('status')).toHaveTextContent(/You are booked/);
  });
});
