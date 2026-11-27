import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import chatops from '../../../messages/en/chatops.json';
import community from '../../../messages/en/community.json';
import partners from '../../../messages/en/partners.json';
import portal from '../../../messages/en/portal.json';
import { server } from '@/test/msw';
import { messages, renderApp } from '@/test/render';
import { PortalApp } from './portal-app';
import { brandStyle, getPortalToken, portalHref, setPortalToken } from './portal-client';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/', useParams: () => ({}) };
});

const msgs = { ...messages, portal, partners, community, chatops };
const info = (over: Record<string, unknown> = {}) => ({
  name: 'Acme Help', kind: 'customer', slug: 'help', tenant: 'acme', branding: { title: 'Acme Help', accent: 'green' }, signIn: { password: true, emailOtp: true, otpAfterPassword: false, sso: false }, ...over,
});

beforeEach(() => sessionStorage.clear());

describe('branding', () => {
  it('only re-points the primary colour at design tokens, never at raw colours', () => {
    const s = brandStyle({ accent: 'purple', radius: 'lg' });
    expect(s['--k-primary']).toBe('var(--k-tag-purple-fg)');
    expect(s['--k-radius']).toBe('var(--k-radius-lg)');
    expect(Object.values(s).every((v) => v.startsWith('var(--k-'))).toBe(true);
    expect(brandStyle({ accent: '#ff0000' })).toEqual({});
    expect(brandStyle({ accent: 'red; background:url(x)' })).toEqual({});
  });
  it('builds encoded portal links and keeps the token per portal', () => {
    expect(portalHref('acme', 'help', '/tickets')).toBe('/portal/acme/help/tickets');
    setPortalToken('acme', 'help', 'kpt_x');
    expect(getPortalToken('acme', 'help')).toBe('kpt_x');
    expect(getPortalToken('acme', 'other')).toBeNull();
    setPortalToken('acme', 'help', null);
    expect(getPortalToken('acme', 'help')).toBeNull();
  });
});

describe('PortalApp', () => {
  it('shows the branded sign-in and signs in with email and password', async () => {
    let body: unknown;
    server.use(
      http.get('/api/v1/portal/public/acme/help', () => HttpResponse.json({ data: info() })),
      http.post('/api/v1/portal/public/acme/help/login', async ({ request }) => { body = await request.json(); return HttpResponse.json({ data: { status: 'ok', accessToken: 'kpt_abc' } }); }),
      http.get('/api/v1/portal/me', () => HttpResponse.json({ data: { id: 'u', email: 'a@b.test', name: 'Ada', locale: 'en', role: 'customer_user', kind: 'customer', permissions: ['tickets.read'], accountId: 'c', partnerId: null, programmeIds: [], capabilities: { support: false } } })),
    );
    renderApp(<PortalApp tenant="acme" portal="help" path={[]} />, { msgs });
    await userEvent.type(await screen.findByLabelText('Email'), 'a@b.test');
    await userEvent.type(screen.getByLabelText('Password'), 'hunter2hunter2');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(body).toEqual({ email: 'a@b.test', password: 'hunter2hunter2' }));
    await waitFor(() => expect(getPortalToken('acme', 'help')).toBe('kpt_abc'));
  });

  it('says "not available" when the support service is not bound', async () => {
    setPortalToken('acme', 'help', 'kpt_abc');
    server.use(
      http.get('/api/v1/portal/public/acme/help', () => HttpResponse.json({ data: info() })),
      http.get('/api/v1/portal/me', () => HttpResponse.json({ data: { id: 'u', email: 'a@b.test', name: 'Ada', locale: 'en', role: 'customer_user', kind: 'customer', permissions: ['tickets.read'], accountId: 'c', partnerId: null, programmeIds: [], capabilities: { support: false } } })),
      http.get('/api/v1/portal/tickets', () => HttpResponse.json({ data: [], meta: { available: false } })),
    );
    renderApp(<PortalApp tenant="acme" portal="help" path={['tickets']} />, { msgs });
    expect(await screen.findByText(portal.common.notAvailable)).toBeTruthy();
  });

  it('signs a user with an expired token back out', async () => {
    setPortalToken('acme', 'help', 'kpt_dead');
    server.use(
      http.get('/api/v1/portal/public/acme/help', () => HttpResponse.json({ data: info() })),
      http.get('/api/v1/portal/me', () => HttpResponse.json({ title: 'Unauthorized', status: 401 }, { status: 401 })),
    );
    renderApp(<PortalApp tenant="acme" portal="help" path={[]} />, { msgs });
    await waitFor(() => expect(getPortalToken('acme', 'help')).toBeNull());
    expect(await screen.findByRole('button', { name: 'Sign in' })).toBeTruthy();
  });

  it('shows a plain message for an unknown portal', async () => {
    server.use(http.get('/api/v1/portal/public/acme/nope', () => HttpResponse.json({ title: 'Not Found', status: 404 }, { status: 404 })));
    renderApp(<PortalApp tenant="acme" portal="nope" path={[]} />, { msgs });
    expect(await screen.findByText(portal.notFound)).toBeTruthy();
  });
});
