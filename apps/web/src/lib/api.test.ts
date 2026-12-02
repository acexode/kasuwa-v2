import { http, HttpResponse } from 'msw';
import { server } from '@/test/msw';
import { api, ApiError, isPolicyGate, setAccessToken, setOnAuthFailure, setPolicyGateNavigation, setTenant } from './api';

beforeEach(() => {
  setAccessToken('tok1');
  setTenant('acme');
  setOnAuthFailure(null);
});

describe('api client', () => {
  it('attaches bearer token and tenant header and builds query strings', async () => {
    let seen: Request | undefined;
    server.use(http.get('/api/v1/records/person', ({ request }) => { seen = request; return HttpResponse.json({ data: [], pageInfo: { endCursor: null, hasNextPage: false } }); }));
    await api.get('/records/person', { query: { limit: 10, cursor: undefined, q: 'a b' } });
    expect(seen!.headers.get('authorization')).toBe('Bearer tok1');
    expect(seen!.headers.get('x-kasuwa-tenant')).toBe('acme');
    expect(new URL(seen!.url).search).toBe('?limit=10&q=a+b');
  });

  it('sends Idempotency-Key and If-Match when given', async () => {
    let seen: Request | undefined;
    server.use(http.patch('/api/v1/records/person/1', ({ request }) => { seen = request; return HttpResponse.json({ data: {} }); }));
    await api.patch('/records/person/1', { a: 1 }, { ifMatch: '2026-01-01T00:00:00Z', idempotencyKey: 'k1' });
    expect(seen!.headers.get('if-match')).toBe('2026-01-01T00:00:00Z');
    expect(seen!.headers.get('idempotency-key')).toBe('k1');
  });

  it('parses problem+json into a typed ApiError with field errors', async () => {
    server.use(
      http.post('/api/v1/records/person', () =>
        HttpResponse.json(
          { type: 'about:blank', title: 'Validation failed', status: 422, detail: 'Bad input', errors: [{ field: 'name.firstName', message: 'Required' }] },
          { status: 422, headers: { 'Content-Type': 'application/problem+json' } },
        ),
      ),
    );
    const err = (await api.post('/records/person', {}).catch((e: unknown) => e)) as ApiError;
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(422);
    expect(err.isValidation).toBe(true);
    expect(err.fieldErrors).toEqual({ 'name.firstName': 'Required' });
    expect(err.message).toBe('Bad input');
  });

  it('survives non-JSON error bodies', async () => {
    server.use(http.get('/api/v1/x', () => new HttpResponse('boom', { status: 502 })));
    const err = (await api.get('/x').catch((e: unknown) => e)) as ApiError;
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(502);
  });

  it('refreshes once on 401 and retries with the new token (single flight)', async () => {
    let refreshes = 0;
    server.use(
      http.post('/api/v1/auth/refresh', () => { refreshes++; return HttpResponse.json({ accessToken: 'tok2' }); }),
      http.get('/api/v1/me-data', ({ request }) =>
        request.headers.get('authorization') === 'Bearer tok2' ? HttpResponse.json({ data: 'ok' }) : new HttpResponse(null, { status: 401 }),
      ),
    );
    const [a, b] = await Promise.all([api.get<{ data: string }>('/me-data'), api.get<{ data: string }>('/me-data')]);
    expect(a.data).toBe('ok');
    expect(b.data).toBe('ok');
    expect(refreshes).toBe(1);
  });

  it('calls onAuthFailure and throws when refresh fails', async () => {
    const fail = vi.fn();
    setOnAuthFailure(fail);
    server.use(
      http.post('/api/v1/auth/refresh', () => new HttpResponse(null, { status: 401 })),
      http.get('/api/v1/secret', () => new HttpResponse(null, { status: 401 })),
    );
    await expect(api.get('/secret')).rejects.toMatchObject({ status: 401 });
    expect(fail).toHaveBeenCalled();
  });

  it('does not try to refresh for failed logins', async () => {
    let refreshes = 0;
    server.use(
      http.post('/api/v1/auth/refresh', () => { refreshes++; return HttpResponse.json({ accessToken: 'x' }); }),
      http.post('/api/v1/auth/login', () => HttpResponse.json({ title: 'Invalid credentials', status: 401 }, { status: 401 })),
    );
    await expect(api.post('/auth/login', { email: 'a', password: 'b' })).rejects.toMatchObject({ status: 401, title: 'Invalid credentials' });
    expect(refreshes).toBe(0);
  });

  it('returns undefined for 204', async () => {
    server.use(http.delete('/api/v1/records/person/1', () => new HttpResponse(null, { status: 204 })));
    await expect(api.delete('/records/person/1')).resolves.toBeUndefined();
  });

  it('sends people to their security page when a workspace policy gate blocks them', async () => {
    const to = vi.fn();
    setPolicyGateNavigation(to);
    server.use(
      http.get('/api/v1/gated', () => HttpResponse.json({ type: 'https://kasuwa.dev/problems/password-expired', title: 'Forbidden', status: 403 }, { status: 403 })),
      http.get('/api/v1/other', () => HttpResponse.json({ type: 'https://kasuwa.dev/problems/forbidden', title: 'Forbidden', status: 403 }, { status: 403 })),
    );
    await expect(api.get('/gated')).rejects.toMatchObject({ status: 403 });
    expect(to).toHaveBeenCalledWith('/acme/settings/profile/security?required=password');
    to.mockClear();
    await expect(api.get('/other')).rejects.toMatchObject({ status: 403 });
    expect(to).not.toHaveBeenCalled();
  });
});

describe('policy gates', () => {
  it('recognises only the password-expired and two-factor-required 403s', () => {
    expect(isPolicyGate({ status: 403, type: 'https://kasuwa.dev/problems/password-expired' })).toBe(true);
    expect(isPolicyGate({ status: 403, type: 'https://kasuwa.dev/problems/two-factor-required' })).toBe(true);
    expect(isPolicyGate({ status: 403, type: 'https://kasuwa.dev/problems/forbidden' })).toBe(false);
    expect(isPolicyGate({ status: 401, type: 'https://kasuwa.dev/problems/password-expired' })).toBe(false);
  });
});
