import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { renderApp, messages } from '@/test/render';
import { server } from '@/test/msw';
import { getAccessToken, setAccessToken } from '@/lib/api';
import access from '../../../messages/en/access.json';
import wsettings from '../../../messages/en/wsettings.json';
import { MembersPage } from './members/members-page';
import { SecondFactorStep } from './security/login-steps';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/', useParams: () => ({}) };
});

const msgs = { ...messages, access, wsettings };

beforeEach(() => {
  setAccessToken(null);
  server.use(http.post('/api/v1/auth/refresh', () => new HttpResponse(null, { status: 401 })));
});

describe('members page', () => {
  it('lists members and sends an invitation with the chosen role', async () => {
    let invited: unknown;
    server.use(
      http.get('/api/v1/members/admin', () => HttpResponse.json({ data: [{ id: 'm1', userId: 'u1', email: 'ada@acme.test', name: 'Ada', status: 'active', roleIds: ['r1'], attributes: {} }] })),
      http.get('/api/v1/roles', () => HttpResponse.json({ data: [{ id: 'r1', label: 'Admin' }, { id: 'r2', label: 'Member' }] })),
      http.get('/api/v1/invitations', () => HttpResponse.json({ data: [] })),
      http.post('/api/v1/invitations', async ({ request }) => { invited = await request.json(); return HttpResponse.json({ data: {} }, { status: 201 }); }),
    );
    renderApp(<MembersPage />, { msgs });
    expect(await screen.findByText('ada@acme.test')).toBeTruthy();
    await userEvent.click(screen.getByRole('tab', { name: /Invites/ }));
    expect(await screen.findByText('No pending invitations')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Invite people' }));
    await userEvent.type(await screen.findByLabelText('Email'), 'new@acme.test');
    await userEvent.click(screen.getByRole('button', { name: 'Send 1 invite' }));
    await waitFor(() => expect(invited).toEqual({ email: 'new@acme.test', roleId: 'r1' }));
  });
});

describe('second factor step', () => {
  it('verifies the code against the challenge and stores the access token', async () => {
    let body: unknown;
    server.use(http.post('/api/v1/auth/2fa/verify', async ({ request }) => { body = await request.json(); return HttpResponse.json({ accessToken: 'jwt2' }); }));
    const done = vi.fn();
    renderApp(<SecondFactorStep token="chal" onDone={done} />, { msgs });
    // Six digits submit on their own; there is no Verify button in this mode.
    await userEvent.type(screen.getByLabelText(/Authenticator or backup code/), '123456');
    await waitFor(() => expect(done).toHaveBeenCalled());
    expect(body).toEqual({ token: 'chal', code: '123456', method: 'totp' });
    expect(getAccessToken()).toBe('jwt2');
  });
});
