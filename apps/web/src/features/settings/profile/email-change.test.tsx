import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { renderApp, messages } from '@/test/render';
import { server } from '@/test/msw';
import { setAccessToken } from '@/lib/api';
import profileMsgs from '../../../../messages/en/profile.json';
import authMsgs from '../../../../messages/en/auth.json';
import { ConfirmEmail } from './confirm-email';
import { ProfilePage } from './profile-page';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/acme/settings/profile', useParams: () => ({ tenant: 'acme' }) };
});

const PROFILE = {
  id: 'u1', email: 'ada@acme.test', emailVerifiedAt: '2026-01-01T00:00:00Z', name: 'Ada Lovelace', givenNames: ['Ada'], familyName: 'Lovelace', avatarUrl: null,
  locale: 'en', timeZone: 'Africa/Lagos', preferences: {}, passwordChangedAt: '2026-01-01T00:00:00Z', permissionFlags: [],
};
const msgs = { ...messages, profile: profileMsgs, auth: authMsgs };

beforeEach(() => {
  setAccessToken(null);
  server.use(
    http.post('/api/v1/auth/refresh', () => HttpResponse.json({ accessToken: 'jwt' })),
    http.get('/api/v1/auth/me', () => HttpResponse.json({ data: { user: { id: 'u1', email: 'ada@acme.test', name: 'Ada Lovelace' }, memberships: [{ memberId: 'm1', status: 'active', tenant: { id: 't1', slug: 'acme', name: 'Acme' } }] } })),
    http.get('/api/v1/me/profile', () => HttpResponse.json({ data: PROFILE })),
  );
});

describe('email change card', () => {
  it('asks for the new address and current password, then posts the request', async () => {
    let body: unknown;
    server.use(
      http.get('/api/v1/me/email-change', () => HttpResponse.json({ data: null })),
      http.post('/api/v1/me/email-change', async ({ request }) => { body = await request.json(); return HttpResponse.json({ data: { newEmail: 'ada@new.test', expiresAt: '2026-12-01T00:00:00Z' } }, { status: 202 }); }),
    );
    renderApp(<ProfilePage />, { msgs });
    await userEvent.click(await screen.findByRole('button', { name: 'Change email' }));
    const send = screen.getByRole('button', { name: 'Send confirmation link' });
    expect((send as HTMLButtonElement).disabled).toBe(true);
    await userEvent.type(screen.getByLabelText('New email address'), 'ada@new.test');
    await userEvent.type(screen.getByLabelText('Your password, to confirm'), 'hunter2-hunter2');
    await userEvent.click(send);
    await waitFor(() => expect(body).toEqual({ newEmail: 'ada@new.test', currentPassword: 'hunter2-hunter2' }));
  });

  it('shows a pending change and lets the user cancel it', async () => {
    let cancelled = false;
    server.use(
      http.get('/api/v1/me/email-change', () => HttpResponse.json({ data: cancelled ? null : { newEmail: 'ada@new.test', expiresAt: '2026-12-01T00:00:00Z', requestedAt: '2026-11-30T00:00:00Z' } })),
      http.delete('/api/v1/me/email-change', () => { cancelled = true; return new HttpResponse(null, { status: 204 }); }),
    );
    renderApp(<ProfilePage />, { msgs });
    expect(await screen.findByText(/Waiting for you to confirm ada@new.test/)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel change' }));
    await waitFor(() => expect(screen.queryByText(/Waiting for you to confirm/)).toBeNull());
  });
});

describe('confirm email page', () => {
  it('confirms only on click and then points to sign-in', async () => {
    let token: unknown;
    server.use(http.post('/api/v1/auth/email-change/confirm', async ({ request }) => { token = ((await request.json()) as { token: string }).token; return HttpResponse.json({ data: { email: 'ada@new.test' } }); }));
    renderApp(<ConfirmEmail token="tok-123" />, { msgs });
    expect(token).toBeUndefined();
    await userEvent.click(screen.getByRole('button', { name: 'Confirm email' }));
    expect(await screen.findByText(/Your email is now ada@new.test/)).toBeTruthy();
    expect(token).toBe('tok-123');
    expect(screen.getByRole('link', { name: 'Sign in' }).getAttribute('href')).toBe('/sign-in');
  });

  it('shows an error for an invalid or used link', async () => {
    server.use(http.post('/api/v1/auth/email-change/confirm', () => HttpResponse.json({ type: 'about:blank', title: 'Bad Request', status: 400 }, { status: 400, headers: { 'content-type': 'application/problem+json' } })));
    renderApp(<ConfirmEmail token="tok-bad" />, { msgs });
    await userEvent.click(screen.getByRole('button', { name: 'Confirm email' }));
    expect(await screen.findByText(/invalid or has expired/)).toBeTruthy();
  });
});
