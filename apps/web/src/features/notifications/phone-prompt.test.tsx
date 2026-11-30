import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import recordPage from '../../../messages/en/recordPage.json';
import { server } from '@/test/msw';
import { messages, renderApp } from '@/test/render';
import { PhonePrompt, whatsappIsOn } from './preferences-page';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/', useParams: () => ({ tenant: 'acme' }) };
});

const msgs = { ...messages, recordPage };

describe('whatsappIsOn', () => {
  it('follows the defaults and explicit choices', () => {
    // forecast.lock_reminder defaults to WhatsApp on
    expect(whatsappIsOn([])).toBe(true);
    expect(whatsappIsOn([{ type: '*', channel: 'whatsapp', enabled: false }, { type: 'forecast.lock_reminder', channel: 'whatsapp', enabled: false }])).toBe(false);
    expect(whatsappIsOn([{ type: 'mention', channel: 'whatsapp', enabled: true }])).toBe(true);
  });
});

const handlers = (phone: string | null, prefs: unknown[]) => [
  http.post('/api/v1/auth/refresh', () => HttpResponse.json({ accessToken: 'jwt' })),
  http.get('/api/v1/auth/me', () => HttpResponse.json({ data: { user: { id: 'u1', email: 'ada@acme.test', name: 'Ada' }, memberships: [{ memberId: 'm1', status: 'active', tenant: { id: 't1', slug: 'acme', name: 'Acme' } }] } })),
  http.get('/api/v1/me/profile', () => HttpResponse.json({ data: { id: 'u1', email: 'ada@acme.test', name: 'Ada', phone, permissionFlags: [], preferences: {} } })),
  http.get('/api/v1/notifications/preferences', () => HttpResponse.json({ data: prefs })),
];

describe('PhonePrompt', () => {
  it('asks for a number when WhatsApp is on and the profile has none, linking to the phone field', async () => {
    server.use(...handlers(null, []));
    renderApp(<PhonePrompt />, { msgs });
    expect(await screen.findByText('Add your phone number to get WhatsApp notifications')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Add your number' })).toHaveAttribute('href', '/acme/settings/profile#phone');
  });

  it('stays quiet with a number, or with WhatsApp off', async () => {
    server.use(...handlers('+2348012345678', []));
    const a = renderApp(<PhonePrompt />, { msgs });
    await new Promise((r) => setTimeout(r, 150));
    expect(screen.queryByText(/Add your phone number/)).toBeNull();
    a.unmount();
    server.use(...handlers(null, [{ type: '*', channel: 'whatsapp', enabled: false }, { type: 'forecast.lock_reminder', channel: 'whatsapp', enabled: false }]));
    renderApp(<PhonePrompt />, { msgs });
    await new Promise((r) => setTimeout(r, 150));
    expect(screen.queryByText(/Add your phone number/)).toBeNull();
  });
});
