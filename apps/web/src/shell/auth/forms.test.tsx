import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { router } from '@/test/navigation-mock';
import { renderApp } from '@/test/render';
import { server } from '@/test/msw';
import { setAccessToken } from '@/lib/api';
import { SignInForm, SignUpForm } from './forms';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/', useParams: () => ({}) };
});

const me = { data: { user: { id: 'u1', email: 'ada@acme.test', name: 'Ada' }, memberships: [{ tenantId: 't1', slug: 'acme', name: 'Acme' }] } };

beforeEach(() => {
  router.replace.mockClear();
  setAccessToken(null);
  // Bootstrap refresh fails: user starts signed out.
  server.use(http.post('/api/v1/auth/refresh', () => new HttpResponse(null, { status: 401 })));
});

describe('sign-in flow (against the HTTP contract, mocked)', () => {
  it('logs in, loads /auth/me and routes to the first workspace', async () => {
    let loginBody: unknown;
    server.use(
      http.post('/api/v1/auth/login', async ({ request }) => { loginBody = await request.json(); return HttpResponse.json({ accessToken: 'jwt' }); }),
      http.get('/api/v1/auth/me', ({ request }) => (request.headers.get('authorization') === 'Bearer jwt' ? HttpResponse.json(me) : new HttpResponse(null, { status: 401 }))),
    );
    renderApp(<SignInForm />);
    await userEvent.type(screen.getByLabelText('Email'), 'ada@acme.test');
    await userEvent.type(screen.getByLabelText('Password'), 'secret123');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/acme'));
    expect(loginBody).toEqual({ email: 'ada@acme.test', password: 'secret123' });
  });

  it('shows the problem+json detail on bad credentials', async () => {
    server.use(
      http.post('/api/v1/auth/login', () =>
        HttpResponse.json({ title: 'Unauthorized', status: 401, detail: 'Invalid email or password' }, { status: 401, headers: { 'Content-Type': 'application/problem+json' } }),
      ),
    );
    renderApp(<SignInForm />);
    await userEvent.type(screen.getByLabelText('Email'), 'a@b.co');
    await userEvent.type(screen.getByLabelText('Password'), 'x');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid email or password');
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('sign-up maps field errors onto inputs', async () => {
    server.use(
      http.post('/api/v1/auth/signup', () =>
        HttpResponse.json({ title: 'Validation failed', status: 422, errors: [{ field: 'email', message: 'Email already registered' }] }, { status: 422 }),
      ),
    );
    renderApp(<SignUpForm />);
    await userEvent.type(screen.getByLabelText('Full name'), 'Ada');
    await userEvent.type(screen.getByLabelText('Email'), 'ada@acme.test');
    await userEvent.type(screen.getByLabelText('Password'), 'secret123');
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText('Email already registered')).toBeInTheDocument();
  });

  it('redirects an already signed-in user', async () => {
    server.use(
      http.post('/api/v1/auth/refresh', () => HttpResponse.json({ accessToken: 'jwt' })),
      http.get('/api/v1/auth/me', () => HttpResponse.json(me)),
    );
    renderApp(<SignInForm />);
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/acme'));
  });
});
