import { screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setAccessToken } from '@/lib/api';
import { server } from '@/test/msw';
import { messages, renderApp } from '@/test/render';
import settingsNav from '../../../messages/en/settingsNav.json';
import wsettings from '../../../messages/en/wsettings.json';
import en from '../../../messages/en/w24d.json';
import fr from '../../../messages/fr/w24d.json';
import pcm from '../../../messages/pcm/w24d.json';
import { DataWarehousePage } from './insights/data-warehouse-page';
import { DuplicateWarning } from './records/duplicate-warning';
import { RecordApprovalCard } from './records/record-approval-card';
import { EnvelopeList } from './esign/envelope-list';
import { TargetsAdminCard } from './sales/gamification-admin';
import { setSampleMode } from './sample';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/acme/settings/data-warehouse', useParams: () => ({ tenant: 'acme' }) };
});

const msgs = { ...messages, settingsNav, wsettings };
const json = (data: unknown) => HttpResponse.json({ data });
const as = (flags: string[]) => server.use(
  http.post('/api/v1/auth/refresh', () => HttpResponse.json({ accessToken: 'jwt' })),
  http.get('/api/v1/auth/me', () => HttpResponse.json({ data: { user: { id: 'u1', email: 'ada@acme.test', name: 'Ada' }, memberships: [{ memberId: 'm1', status: 'active', tenant: { id: 't1', slug: 'acme', name: 'Acme' } }] } })),
  http.get('/api/v1/admin/access', () => json({ isInstanceAdmin: false })),
  http.get('/api/v1/me/profile', () => json({ id: 'u1', name: 'Ada', permissionFlags: flags, preferences: {} })),
);

beforeEach(() => { setAccessToken(null); setSampleMode('populated'); });
afterEach(() => setSampleMode('populated'));

const keys = (o: unknown, p = ''): string[] => (o && typeof o === 'object' ? Object.entries(o).flatMap(([k, v]) => keys(v, `${p}${k}.`)) : [p]);

describe('w24d catalogs', () => {
  it('has the same keys in en, fr and pcm', () => {
    expect(keys(fr).sort()).toEqual(keys(en).sort());
    expect(keys(pcm).sort()).toEqual(keys(en).sort());
  });
});

describe('data warehouse page', () => {
  it('lists syncs and offers New sync to a revenue admin', async () => {
    as(['REVENUE_ADMIN']);
    renderApp(<DataWarehousePage />, { msgs });
    expect(await screen.findByText('Finance reporting')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /new sync/i })).toBeInTheDocument();
  });

  it('shows the empty state', async () => {
    as(['REVENUE_ADMIN']);
    setSampleMode('empty');
    renderApp(<DataWarehousePage />, { msgs });
    expect(await screen.findByText(en.warehouse.empty)).toBeInTheDocument();
  });

  it('shows the error state', async () => {
    as(['REVENUE_ADMIN']);
    setSampleMode('error');
    renderApp(<DataWarehousePage />, { msgs });
    expect(await screen.findByText(en.warehouse.loadError)).toBeInTheDocument();
  });

  it('hides New sync and says why for someone without the flag', async () => {
    as(['WORKSPACE']);
    renderApp(<DataWarehousePage />, { msgs });
    // The note shows while the profile loads and again once it says no flag; assert the settled state.
    await waitFor(() => {
      expect(screen.getByText(en.warehouse.adminOnly)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /new sync/i })).not.toBeInTheDocument();
    });
  });
});

describe('duplicate warning', () => {
  it('warns when the draft matches an existing record', async () => {
    as([]);
    renderApp(<DuplicateWarning object="person" record={{ name: { firstName: 'Adebayo', lastName: 'Ogunleye' } }} />);
    expect(await screen.findByText('Adebayo Ogunleye')).toBeInTheDocument();
  });

  it('stays quiet when nothing matches', async () => {
    as([]);
    renderApp(<DuplicateWarning object="person" record={{ name: { firstName: 'Zzz', lastName: 'Zzz' } }} />);
    await waitFor(() => expect(screen.queryByTestId('duplicate-warning')).not.toBeInTheDocument());
  });
});

describe('envelope list', () => {
  const row = { id: 'e1', name: 'Distribution agreement', status: 'SENT', subject: null, message: null, target: null, sourceFileId: 'f1', signedFileId: null, certificateFileId: null, documentHash: null, signedHash: null, signingOrder: 'SEQUENTIAL', requireOtp: true, isProposal: false, sentAt: '2026-12-03T09:15:00Z', completedAt: null, expiresAt: null, createdAt: '2026-12-03T09:10:00Z' };

  it('shows the real envelope rows with their status and a Manage action', async () => {
    as([]);
    server.use(http.get('/api/v1/esign/envelopes', () => json([row])));
    renderApp(<EnvelopeList object="opportunity" recordId="r1" canSend />);
    expect(await screen.findByText('Distribution agreement')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: en.esign.manage })).toBeInTheDocument();
  });

  it('renders nothing when there are no requests', async () => {
    as([]);
    server.use(http.get('/api/v1/esign/envelopes', () => json([])));
    renderApp(<EnvelopeList object="opportunity" recordId="r1" canSend />);
    await waitFor(() => expect(screen.queryByTestId('envelope-list')).not.toBeInTheDocument());
  });

  it('says so when it cannot load', async () => {
    as([]);
    server.use(http.get('/api/v1/esign/envelopes', () => HttpResponse.json({ error: { code: 'x', message: 'x' } }, { status: 500 })));
    renderApp(<EnvelopeList object="opportunity" recordId="r1" canSend={false} />);
    expect(await screen.findByText(en.esign.loadError)).toBeInTheDocument();
  });
});

describe('record approval card', () => {
  it('offers submit and lists workflow runs', async () => {
    as([]);
    renderApp(<RecordApprovalCard object="opportunity" recordId="r1" />);
    expect(await screen.findByRole('button', { name: en.approval.submit })).toBeEnabled();
    expect(await screen.findByText('Welcome new account')).toBeInTheDocument();
  });

  it('shows the empty states', async () => {
    as([]);
    setSampleMode('empty');
    renderApp(<RecordApprovalCard object="opportunity" recordId="r1" />);
    expect(await screen.findByText(en.approval.noProcess)).toBeInTheDocument();
    expect(await screen.findByText(en.approval.noRuns)).toBeInTheDocument();
  });

  it('disables submit on a deleted record', async () => {
    as([]);
    renderApp(<RecordApprovalCard object="opportunity" recordId="r1" readOnly />);
    expect(await screen.findByRole('button', { name: en.approval.submit })).toBeDisabled();
  });
});

describe('gamification targets', () => {
  it('hides the admin action without REVENUE_ADMIN', async () => {
    as(['WORKSPACE']);
    renderApp(<TargetsAdminCard />);
    await waitFor(() => expect(screen.queryByRole('button', { name: en.gamification.newTarget })).not.toBeInTheDocument());
  });

  it('shows the new target action to a revenue admin', async () => {
    as(['REVENUE_ADMIN']);
    renderApp(<TargetsAdminCard />);
    expect(await screen.findByRole('button', { name: new RegExp(en.gamification.newTarget, 'i') })).toBeInTheDocument();
  });
});
