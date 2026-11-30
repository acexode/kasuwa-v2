import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import portal from '../../../messages/en/portal.json';
import { server } from '@/test/msw';
import { messages, renderApp } from '@/test/render';
import { BpoPortal } from './bpo-portal';
import { PortalContext, type PortalCtx } from './portal-context';
import { portalFetch, type PortalInfo, type PortalMe } from './portal-client';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/', useParams: () => ({}) };
});

const msgs = { ...messages, portal };
const P = 'p-1';
const base = `/api/v1/portal/bpo/programmes/${P}`;
const TOKEN = 'kpt_test';

const ctx = (can: (perm: string) => boolean = () => true): PortalCtx => ({
  tenant: 'acme', portal: 'client', token: TOKEN, info: { name: 'Client', kind: 'bpo', slug: 'client', tenant: 'acme' } as unknown as PortalInfo, me: { permissions: [] } as unknown as PortalMe,
  get: (path) => portalFetch(path, { token: TOKEN }),
  send: (method, path, body) => portalFetch(path, { method, body, token: TOKEN }),
  href: (path = '') => path, can, signOut: async () => undefined,
});

const show = (can?: (perm: string) => boolean) => renderApp(<PortalContext.Provider value={ctx(can)}><BpoPortal /></PortalContext.Provider>, { msgs });
const openTab = async (name: string) => userEvent.click(await screen.findByRole('tab', { name }));

beforeEach(() => {
  server.use(http.get('/api/v1/portal/bpo/programmes', () => HttpResponse.json({ data: [{ id: P, name: 'Telco care', slug: 'telco' }] })));
});

describe('BPO portal: reports', () => {
  const reports = [{ id: 'sla:2026-11', kind: 'sla', name: 'SLA summary', period: '2026-11', url: `${base}/reports/sla/download?period=2026-11&format=csv`, pdfUrl: `${base}/reports/sla/download?period=2026-11&format=pdf` }];

  it('lists reports and downloads one with the portal token', async () => {
    let auth: string | null = null;
    server.use(
      http.get(`${base}/reports`, () => HttpResponse.json({ data: reports, meta: { available: true } })),
      http.get(`${base}/reports/sla/download`, ({ request }) => { auth = request.headers.get('authorization'); return new HttpResponse('Area,Measure\r\n', { headers: { 'content-type': 'text/csv' } }); }),
    );
    const created = vi.fn(() => 'blob:x');
    const revoked = vi.fn();
    Object.assign(URL, { createObjectURL: created, revokeObjectURL: revoked });
    const clicked: string[] = [];
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { clicked.push(this.download); });
    show();
    await openTab('Reports');
    expect(await screen.findByText('SLA summary')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Download SLA summary for 2026-11 as PDF' })).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Download SLA summary for 2026-11 as CSV' }));
    await waitFor(() => expect(clicked).toEqual(['SLA summary 2026-11.csv']));
    expect(auth).toBe(`Bearer ${TOKEN}`);
    expect(created).toHaveBeenCalled();
    expect(revoked).toHaveBeenCalledWith('blob:x');
    click.mockRestore();
  });

  it('says so when the download fails', async () => {
    server.use(
      http.get(`${base}/reports`, () => HttpResponse.json({ data: reports, meta: { available: true } })),
      http.get(`${base}/reports/sla/download`, () => new HttpResponse(null, { status: 404 })),
    );
    show();
    await openTab('Reports');
    await userEvent.click(await screen.findByRole('button', { name: 'Download SLA summary for 2026-11 as CSV' }));
    expect((await screen.findByRole('alert')).textContent).toBe(portal.bpo.downloadFailed);
  });

  it('shows "not available" when the reports provider is missing', async () => {
    server.use(http.get(`${base}/reports`, () => HttpResponse.json({ data: [], meta: { available: false } })));
    show();
    await openTab('Reports');
    expect(await screen.findByText(portal.bpo.notAvailable)).toBeTruthy();
  });
});

describe('BPO portal: usage statement', () => {
  it('prices the lines that have rates and marks the rest unpriced', async () => {
    let period = '';
    server.use(http.get(`${base}/usage`, ({ request }) => {
      period = new URL(request.url).searchParams.get('period') ?? '';
      return HttpResponse.json({
        data: {
          programmeId: P, period, totalMinor: '100000', currencyCode: 'NGN',
          lines: [
            { label: 'Handled calls (inbound)', quantity: 1200, unit: 'calls', amountMinor: null, currencyCode: null },
            { label: 'SMS messages sent', quantity: 200, unit: 'messages', amountMinor: '100000', currencyCode: 'NGN' },
          ],
        },
        meta: { available: true },
      });
    }));
    show();
    await openTab('Usage');
    expect(await screen.findByText('Handled calls (inbound)')).toBeTruthy();
    expect(screen.getAllByText('Unpriced')).toHaveLength(1);
    expect(screen.getByText(/1,?200 calls/)).toBeTruthy();
    expect(screen.getAllByText(/1,?000\.00/)).toHaveLength(2); // the SMS line and the total: 100000 minor units = 1,000.00 NGN
    expect(screen.getByText(portal.bpo.unpricedNote)).toBeTruthy();
    expect(period).toMatch(/^\d{4}-\d{2}$/);
  });
});

describe('BPO portal: script approval', () => {
  const pending = [{ id: 's-1', name: 'Greeting', version: '3', programmeId: P, submittedAt: '2026-11-01T00:00:00Z', summary: 'Opening line' }];

  it('approves with an optional comment and confirms', async () => {
    const bodies: unknown[] = [];
    let listed = pending;
    server.use(
      http.get(`${base}/scripts`, () => HttpResponse.json({ data: listed, meta: { available: true } })),
      http.post(`${base}/scripts/s-1/decision`, async ({ request }) => { bodies.push(await request.json()); listed = []; return HttpResponse.json({ data: { id: 'd', scriptId: 's-1', decision: 'approved' } }, { status: 201 }); }),
    );
    show();
    await openTab('Scripts');
    expect(await screen.findByText('Greeting')).toBeTruthy();
    expect(screen.getByText('Version 3')).toBeTruthy();
    await userEvent.type(screen.getByLabelText('Comment'), 'Tone is right');
    await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(bodies).toEqual([{ decision: 'approved', comment: 'Tone is right' }]));
    expect(await screen.findByText(portal.bpo.decided)).toBeTruthy();
    await waitFor(() => expect(screen.queryByText('Greeting')).toBeNull());
  });

  it('will not reject without a comment and shows a server refusal', async () => {
    server.use(
      http.get(`${base}/scripts`, () => HttpResponse.json({ data: pending, meta: { available: true } })),
      http.post(`${base}/scripts/s-1/decision`, () => HttpResponse.json({ title: 'Conflict', detail: 'This script version already has a decision' }, { status: 409 })),
    );
    show();
    await openTab('Scripts');
    const reject = (await screen.findByRole('button', { name: 'Reject' })) as HTMLButtonElement;
    expect(reject.disabled).toBe(true);
    await userEvent.type(screen.getByLabelText('Comment'), 'Too pushy');
    expect(reject.disabled).toBe(false);
    await userEvent.click(reject);
    expect(await screen.findByText('This script version already has a decision')).toBeTruthy();
  });

  it('shows an empty state when nothing needs approval', async () => {
    server.use(http.get(`${base}/scripts`, () => HttpResponse.json({ data: [], meta: { available: true } })));
    show();
    await openTab('Scripts');
    expect(await screen.findByText(portal.bpo.nothing)).toBeTruthy();
  });
});

describe('BPO portal: recordings', () => {
  const rows = [{ id: 'c-1', programmeId: P, callAt: '2026-11-02T09:30:00Z', durationSeconds: 300, agent: 'Ngozi' }];

  it('asks for a fresh signed link on Play and plays it', async () => {
    let calls = 0;
    server.use(
      http.get(`${base}/recordings`, () => HttpResponse.json({ data: rows, meta: { available: true } })),
      http.get(`${base}/recordings/c-1/url`, () => { calls += 1; return HttpResponse.json({ data: { url: `/api/v1/portal/bpo/recordings/t/${P}/c-1/u/audio?exp=1&sig=abc${calls}` } }); }),
    );
    show();
    await openTab('Recordings');
    expect(await screen.findByText('Ngozi')).toBeTruthy();
    expect(screen.queryByTestId('recording-player')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: /Play the recording from/ }));
    const player = await screen.findByTestId('recording-player');
    expect(player.getAttribute('src')).toContain('sig=abc1');
    expect(calls).toBe(1);
  });

  it('drops an expired link instead of retrying it, and Play again fetches a new one', async () => {
    let calls = 0;
    server.use(
      http.get(`${base}/recordings`, () => HttpResponse.json({ data: rows, meta: { available: true } })),
      http.get(`${base}/recordings/c-1/url`, () => { calls += 1; return HttpResponse.json({ data: { url: `/audio-${calls}` } }); }),
    );
    show();
    await openTab('Recordings');
    await userEvent.click(await screen.findByRole('button', { name: /Play the recording from/ }));
    fireEvent.error(await screen.findByTestId('recording-player'));
    expect(await screen.findByText(portal.bpo.linkExpired)).toBeTruthy();
    expect(screen.queryByTestId('recording-player')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: /Play the recording from/ }));
    expect((await screen.findByTestId('recording-player')).getAttribute('src')).toBe('/audio-2');
    expect(screen.queryByText(portal.bpo.linkExpired)).toBeNull();
  });

  it('shows the refusal when the recording is not the programme\'s', async () => {
    server.use(
      http.get(`${base}/recordings`, () => HttpResponse.json({ data: rows, meta: { available: true } })),
      http.get(`${base}/recordings/c-1/url`, () => HttpResponse.json({ title: 'Not Found', detail: 'Recording not found' }, { status: 404 })),
    );
    show();
    await openTab('Recordings');
    await userEvent.click(await screen.findByRole('button', { name: /Play the recording from/ }));
    expect(await screen.findByText('Recording not found')).toBeTruthy();
    expect(screen.queryByTestId('recording-player')).toBeNull();
  });
});

describe('BPO portal: permissions', () => {
  it('disables the tabs the role does not grant', async () => {
    show((perm) => perm === 'bpo.dashboard');
    server.use(http.get(`${base}/dashboard`, () => HttpResponse.json({ data: { programmeId: P, asOf: '2026-11-01T00:00:00Z', metrics: [] }, meta: { available: true } })));
    const tab = await screen.findByRole('tab', { name: 'Recordings' });
    expect(tab.hasAttribute('disabled') || tab.getAttribute('aria-disabled') === 'true' || tab.getAttribute('data-disabled') !== null).toBe(true);
  });
});
