import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { messages, renderApp } from '@/test/render';
import { server } from '@/test/msw';
import w24cSales from '../../../messages/en/w24cSales.json';
import w24cSequences from '../../../messages/en/w24cSequences.json';
import { MdfClaimForm } from '../partners/mdf-claim-form';
import { DealSplitsCard } from '../sales/deal-splits-card';
import { SequenceEnrolments } from '../sequences/sequence-enrolments';
import { serve } from './test-routes';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/', useParams: () => ({ tenant: 'acme' }) };
});

const send = vi.fn();
vi.mock('../portal/portal-context', async (orig) => ({ ...(await orig<typeof import('../portal/portal-context')>()), usePortal: () => ({ tenant: 'acme', portal: 'p', token: 'tok', send }) }));

const msgs = { ...messages, w24cSales, w24cSequences } as Record<string, unknown>;
const show = (ui: React.ReactElement) => renderApp(ui, { msgs });
const all = { read: true, create: true, update: true, delete: true };

beforeEach(() => {
  serve('populated');
  server.use(
    http.post('/api/v1/auth/refresh', () => new HttpResponse(null, { status: 401 })),
    http.get('/api/v1/tenant', () => HttpResponse.json({ data: { me: { permissionFlags: [] } } })),
    http.get('/api/v1/tenant/object-access', () => HttpResponse.json({ data: { opportunity: all, sequence: all } })),
    http.get('/api/v1/members/directory', () => HttpResponse.json({ data: [{ id: 'm1', name: 'Adaeze Nwosu', email: 'a@x.ng' }, { id: 'm2', name: 'Bashir Danjuma', email: 'b@x.ng' }] })),
  );
});

describe('W24-C screens talk to the real routes', () => {
  it('MDF claim uploads each proof, then claims with the returned file ids', async () => {
    const uploads: string[] = [];
    server.use(http.post('/api/v1/portal/partner/mdf-files', ({ request }) => { uploads.push(decodeURIComponent(request.headers.get('x-file-name') ?? '')); return HttpResponse.json({ data: { fileId: '11111111-1111-4111-8111-111111111111' } }); }));
    send.mockResolvedValue({ data: { id: 'm1', status: 'CLAIM_SUBMITTED', claimAmount: { amountMinor: '100000', currencyCode: 'NGN' } } });
    const done = vi.fn();
    const { container } = show(<MdfClaimForm id="m1" approved={{ amountMinor: '50000000', currencyCode: 'NGN' }} onDone={done} />);
    await userEvent.type(await screen.findByLabelText(/Amount to claim/), '1000');
    await userEvent.upload(container.querySelector('input[type=file]') as HTMLInputElement, new File(['x'], 'receipt photo.png', { type: 'image/png' }));
    await userEvent.click(screen.getByRole('button', { name: w24cSales.claim.submit }));
    await waitFor(() => expect(done).toHaveBeenCalled());
    expect(uploads).toEqual(['receipt photo.png']);
    expect(send).toHaveBeenCalledWith('POST', '/portal/partner/mdf/m1/claim', expect.objectContaining({ evidenceFileIds: ['11111111-1111-4111-8111-111111111111'] }));
  });

  it('deal splits save the whole set with PUT', async () => {
    let body: unknown;
    server.use(http.put('/api/v1/sales/opportunities/:id/splits', async ({ request }) => { body = await request.json(); return HttpResponse.json({ data: { splits: [], total: 100, valid: true } }); }));
    show(<DealSplitsCard opportunityId="o1" />);
    const [first, second] = await screen.findAllByLabelText(w24cSales.splits.percent);
    await userEvent.clear(first!); await userEvent.type(first!, '60');
    await userEvent.clear(second!); await userEvent.type(second!, '40');
    await userEvent.click(screen.getByRole('button', { name: w24cSales.splits.save }));
    await waitFor(() => expect(body).toEqual({ splits: [{ memberId: 'm1', percent: 60, splitType: 'REVENUE' }, { memberId: 'm2', percent: 40, splitType: 'REVENUE' }] }));
  });

  it('stopping an enrolment posts to the stop route and reads the list again', async () => {
    let stopped = '';
    server.use(http.post('/api/v1/sequences/enrolments/:id/stop', ({ params }) => { stopped = String(params.id); return HttpResponse.json({ data: { ok: true } }); }));
    show(<SequenceEnrolments sequenceId="q1" stepCount={4} />);
    await userEvent.click((await screen.findAllByRole('button', { name: w24cSequences.enrolments.stop }))[0]!);
    // The confirmation dialog's button carries the same label and renders last.
    await userEvent.click(screen.getAllByRole('button', { name: w24cSequences.enrolments.stop }).at(-1)!);
    await waitFor(() => expect(stopped).toBe('en-1'));
  });

  it('shows the error state when the API refuses', async () => {
    server.use(http.get('/api/v1/sequences/:id/enrolments', () => HttpResponse.json({ title: 'Forbidden' }, { status: 403 })));
    show(<SequenceEnrolments sequenceId="q1" stepCount={4} />);
    expect(await screen.findByRole('alert')).toBeInTheDocument();
  });
});
