import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import portal from '../../../messages/en/portal.json';
import { server } from '@/test/msw';
import { messages, renderApp } from '@/test/render';
import { PortalApp } from './portal-app';
import { setPortalToken } from './portal-client';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/', useParams: () => ({}) };
});

const msgs = { ...messages, portal };
const info = (signIn: Record<string, unknown> = {}) => ({
  name: 'Acme Help', kind: 'customer', slug: 'help', tenant: 'acme', branding: { title: 'Acme Help' },
  signIn: { password: true, emailOtp: true, otpAfterPassword: false, sso: false, ...signIn },
});
const me = (capabilities: Record<string, boolean>, permissions: string[] = ['tickets.read']) => ({
  id: 'u', email: 'a@b.test', name: 'Ada', locale: 'en', role: 'customer_admin', kind: 'customer', permissions, accountId: 'c', partnerId: null, programmeIds: [], capabilities: { support: true, ...capabilities },
});

beforeEach(() => sessionStorage.clear());

describe('single sign-on', () => {
  it('sends the browser to the provider and remembers the state it left with', async () => {
    server.use(
      http.get('/api/v1/portal/public/acme/help', () => HttpResponse.json({ data: info({ sso: true, ssoLabel: 'Acme ID' }) })),
      http.post('/api/v1/portal/public/acme/help/sso/start', () => HttpResponse.json({ data: { url: 'https://idp.test/authorize?x=1', state: 'sealed-state-value-123456' } })),
    );
    renderApp(<PortalApp tenant="acme" portal="help" path={[]} />, { msgs });
    await userEvent.click(await screen.findByRole('button', { name: 'Continue with Acme ID' }));
    // The state is stored before the browser leaves, so the callback can check it.
    await waitFor(() => expect(sessionStorage.getItem('kasuwa.portal.sso.acme.help')).toBe('sealed-state-value-123456'));
  });

  it('refuses a callback whose state this browser did not start, and signs in when it matches', async () => {
    window.history.pushState({}, '', '/?code=abc&state=other-state-value-0000');
    server.use(http.get('/api/v1/portal/public/acme/help', () => HttpResponse.json({ data: info({ sso: true }) })));
    sessionStorage.setItem('kasuwa.portal.sso.acme.help', 'expected-state-value-1111');
    renderApp(<PortalApp tenant="acme" portal="help" path={['sso', 'callback']} />, { msgs });
    expect(await screen.findByText('Single sign-on did not work. Please try again.')).toBeTruthy();

    let body: unknown;
    window.history.pushState({}, '', '/?code=abc&state=expected-state-value-1111');
    sessionStorage.setItem('kasuwa.portal.sso.acme.help', 'expected-state-value-1111');
    server.use(http.post('/api/v1/portal/public/acme/help/sso/callback', async ({ request }) => { body = await request.json(); return HttpResponse.json({ data: { accessToken: 'kpt_sso' } }); }));
    renderApp(<PortalApp tenant="acme" portal="help" path={['sso', 'callback']} />, { msgs });
    await waitFor(() => expect(body).toEqual({ code: 'abc', state: 'expected-state-value-1111' }));
  });
});

describe('customer self-service', () => {
  const session = (capabilities: Record<string, boolean>, permissions?: string[]) => {
    setPortalToken('acme', 'help', 'kpt_abc');
    server.use(
      http.get('/api/v1/portal/public/acme/help', () => HttpResponse.json({ data: info() })),
      http.get('/api/v1/portal/me', () => HttpResponse.json({ data: me(capabilities, permissions) })),
    );
  };

  it('lists invoices and opens the payment page for one with a balance', async () => {
    session({ invoices: true }, ['tickets.read', 'account.users']);
    let paid = '';
    server.use(
      http.get('/api/v1/portal/invoices', () => HttpResponse.json({ data: [
        { id: 'i1', number: 'INV-1', status: 'ISSUED', currency: 'NGN', totalMinor: '500000', balanceDueMinor: '500000', dueDate: '2026-12-31', payable: true },
        { id: 'i2', number: 'INV-2', status: 'PAID', currency: 'NGN', totalMinor: '100000', balanceDueMinor: '0', dueDate: null, payable: false },
      ] })),
      http.post('/api/v1/portal/invoices/:id/pay', ({ params }) => { paid = String(params.id); return HttpResponse.json({ data: { url: 'https://pay.test/x' } }); }),
    );
    renderApp(<PortalApp tenant="acme" portal="help" path={['invoices']} />, { msgs });
    expect(await screen.findByText('INV-1')).toBeTruthy();
    expect(screen.getByText('Unpaid')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Pay now' })).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'Pay now' }));
    await waitFor(() => expect(paid).toBe('i1'));
  });

  it('sends a callback request with the phone number', async () => {
    session({ callback: true });
    let body: unknown;
    server.use(
      http.get('/api/v1/portal/callbacks', () => HttpResponse.json({ data: [] })),
      http.post('/api/v1/portal/callbacks', async ({ request }) => { body = await request.json(); return HttpResponse.json({ data: { id: 'c1', requested: true } }, { status: 201 }); }),
    );
    renderApp(<PortalApp tenant="acme" portal="help" path={['callback']} />, { msgs });
    const send = await screen.findByRole('button', { name: 'Request callback' });
    expect(send).toBeDisabled();
    await userEvent.type(screen.getByLabelText('Phone number'), '+2348012345678');
    await userEvent.type(screen.getByLabelText(/What is it about/), 'Billing');
    await userEvent.click(send);
    expect(await screen.findByText('Thanks. We will call you back.')).toBeTruthy();
    expect(body).toEqual({ phone: '+2348012345678', topic: 'Billing' });
  });

  it('shows the contact form and saves changes', async () => {
    session({ contact: true });
    let body: unknown;
    server.use(
      http.get('/api/v1/portal/contact', () => HttpResponse.json({ data: { name: 'Ada', email: 'a@b.test', phone: null, linked: true } })),
      http.patch('/api/v1/portal/contact', async ({ request }) => { body = await request.json(); return HttpResponse.json({ data: { name: 'Ada L', email: 'a@b.test', phone: '+2348011111111', linked: true } }); }),
    );
    renderApp(<PortalApp tenant="acme" portal="help" path={['contact']} />, { msgs });
    const name = await screen.findByLabelText('Name');
    await userEvent.clear(name);
    await userEvent.type(name, 'Ada L');
    await userEvent.type(screen.getByLabelText('Phone number'), '+2348011111111');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(body).toEqual({ name: 'Ada L', phone: '+2348011111111' }));
  });

  it('hides a feature the portal has not turned on', async () => {
    session({});
    renderApp(<PortalApp tenant="acme" portal="help" path={['callback']} />, { msgs });
    expect(await screen.findByText(/Welcome, Ada/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Request callback' })).toBeNull();
  });
});
