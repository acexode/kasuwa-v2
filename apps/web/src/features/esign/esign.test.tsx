import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import esign from '../../../messages/en/esign.json';
import { server } from '@/test/msw';
import { messages, renderApp } from '@/test/render';
import { SigningPage } from './signing-page';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/', useParams: () => ({ tenant: 'acme' }) };
});

const msgs = { ...messages, esign };
const base = '/api/v1/public/sign/tok';
const view = (over: Record<string, unknown> = {}) => ({
  envelope: { name: 'Master agreement', message: 'Please review', status: 'SENT', requireOtp: false, isProposal: false },
  signer: { name: 'Ada Obi', email: 'ada@example.com', status: 'VIEWED' },
  canSign: true, blockedReason: null, otpVerified: true, progress: { signed: 0, total: 2 },
  fields: [{ id: 'f1', type: 'SIGNATURE', label: 'Signature', required: true }, { id: 'f2', type: 'DATE', label: 'Date', required: true }], ...over,
});
const noRefresh = http.post('/api/v1/auth/refresh', () => new HttpResponse(null, { status: 401 }));

describe('signing page', () => {
  it('rejects an invalid link', async () => {
    server.use(noRefresh, http.get(base, () => HttpResponse.json({ title: 'Not Found', status: 404 }, { status: 404 })));
    renderApp(<SigningPage token="tok" />, { msgs });
    expect(await screen.findByText('This signing link is not valid.')).toBeInTheDocument();
  });

  it('signs with a typed name after consent and shows the confirmation', async () => {
    let body: { values: Record<string, { kind: string; text?: string }>; consent: boolean } | null = null;
    server.use(
      noRefresh,
      http.get(base, () => HttpResponse.json({ data: view() })),
      http.post(`${base}/sign`, async ({ request }) => { body = (await request.json()) as typeof body; return HttpResponse.json({ data: { signed: true, completed: false } }); }),
    );
    renderApp(<SigningPage token="tok" />, { msgs });
    expect(await screen.findByText('Master agreement')).toBeInTheDocument();
    expect(screen.getByText('0 of 2 signed')).toBeInTheDocument();
    const sign = screen.getByRole('button', { name: 'Sign document' });
    expect(sign).toBeDisabled(); // no consent yet
    await userEvent.click(screen.getByRole('checkbox'));
    await waitFor(() => expect(sign).toBeEnabled()); // name pre-filled from the signer
    await userEvent.click(sign);
    expect(await screen.findByText('Thank you, you have signed.')).toBeInTheDocument();
    expect(body!.consent).toBe(true);
    expect(body!.values.f1).toEqual({ kind: 'typed', text: 'Ada Obi' });
    expect(body!.values.f2!.kind).toBe('date');
  });

  it('asks for the emailed code first when the envelope requires one', async () => {
    let verified = false;
    server.use(
      noRefresh,
      http.get(base, () => HttpResponse.json({ data: view({ envelope: { name: 'NDA', message: null, status: 'SENT', requireOtp: true, isProposal: false }, otpVerified: verified }) })),
      http.post(`${base}/otp`, () => HttpResponse.json({ data: { sent: true } })),
      http.post(`${base}/otp/verify`, async ({ request }) => {
        expect(((await request.json()) as { code: string }).code).toBe('123456');
        verified = true;
        return HttpResponse.json({ data: { verified: true } });
      }),
    );
    renderApp(<SigningPage token="tok" />, { msgs });
    await userEvent.click(await screen.findByRole('button', { name: 'Email me a code' }));
    await userEvent.type(await screen.findByLabelText('Six-digit code'), '12a3456');
    await userEvent.click(screen.getByRole('button', { name: 'Verify' }));
    expect(await screen.findByRole('button', { name: 'Sign document' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Six-digit code')).not.toBeInTheDocument();
  });

  it('explains why a signer cannot sign yet', async () => {
    server.use(noRefresh, http.get(base, () => HttpResponse.json({ data: view({ canSign: false, blockedReason: 'waiting_for_others' }) })));
    renderApp(<SigningPage token="tok" />, { msgs });
    expect(await screen.findByText('Other people need to sign before you.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sign document' })).not.toBeInTheDocument();
  });

  it('shows the server message when signing fails validation', async () => {
    server.use(
      noRefresh,
      http.get(base, () => HttpResponse.json({ data: view() })),
      http.post(`${base}/sign`, () => HttpResponse.json({ title: 'Unprocessable Entity', status: 422, detail: 'Some fields are missing or invalid', errors: [{ field: 'f1', message: 'Type your name' }] }, { status: 422 })),
    );
    renderApp(<SigningPage token="tok" />, { msgs });
    await userEvent.click(await screen.findByRole('checkbox'));
    await userEvent.click(screen.getByRole('button', { name: 'Sign document' }));
    expect(await screen.findByText('Some fields are missing or invalid')).toBeInTheDocument();
  });
});
