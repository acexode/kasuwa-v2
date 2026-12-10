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

beforeEach(() => setAccessToken(null));
afterEach(() => server.resetHandlers());

const SYNC = { id: 's1', name: 'Finance reporting', driver: 'postgres', targetSchema: 'kasuwa', objects: ['opportunity'], intervalMinutes: 1440, isActive: true, lastRunAt: null };
const syncs = (rows: unknown[]) => server.use(http.get('/api/v1/warehouse-syncs', () => json(rows)), http.get('/api/v1/warehouse-syncs/:id/runs', () => json([])));
const dupes = (matches: unknown[]) => server.use(
  http.post('/api/v1/records/person/duplicates/check', () => json({ hasDuplicates: matches.length > 0, matches })),
  http.get('/api/v1/records/person/:id', () => json({ id: 'abcd1234-0000', name: { firstName: 'Adebayo', lastName: 'Ogunleye' } })),
);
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
    syncs([SYNC]);
    renderApp(<DataWarehousePage />, { msgs });
    expect(await screen.findByText('Finance reporting')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /new sync/i })).toBeInTheDocument();
  });

  it('shows the empty state', async () => {
    as(['REVENUE_ADMIN']);
    syncs([]);
    renderApp(<DataWarehousePage />, { msgs });
    expect(await screen.findByText(en.warehouse.empty)).toBeInTheDocument();
  });

  it('shows the error state', async () => {
    as(['REVENUE_ADMIN']);
    server.use(http.get('/api/v1/warehouse-syncs', () => HttpResponse.json({ error: { code: 'x', message: 'x' } }, { status: 500 })));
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
    dupes([{ id: 'abcd1234-0000', score: 0.9, matchedOn: ['name'] }]);
    renderApp(<DuplicateWarning object="person" record={{ name: { firstName: 'Adebayo', lastName: 'Ogunleye' } }} />);
    expect(await screen.findByTestId('duplicate-warning')).toBeInTheDocument();
  });

  it('stays quiet when nothing matches', async () => {
    as([]);
    dupes([]);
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

const approval = (o: { processes?: unknown[]; runs?: unknown[]; runsForbidden?: boolean } = {}) => server.use(
  http.get('/api/v1/records/opportunity/:id/approval', () => json(null)),
  http.get('/api/v1/approval-processes', () => json(o.processes ?? [])),
  http.get('/api/v1/records/opportunity/:id/workflow-runs', () => (o.runsForbidden ? HttpResponse.json({ error: { code: 'forbidden', message: 'no' } }, { status: 403 }) : json(o.runs ?? []))),
);

describe('record approval card', () => {
  it('offers submit and lists workflow runs', async () => {
    as([]);
    approval({ processes: [{ id: 'p1', object: 'opportunity', name: 'Discount sign-off', steps: [{}, {}] }], runs: [{ id: 'r1', workflowId: 'w1', workflowName: 'Welcome new account', status: 'COMPLETED', triggerType: 'RECORD_CREATED', startedAt: '2026-12-03T09:00:00Z', finishedAt: '2026-12-03T09:00:02Z' }] });
    renderApp(<RecordApprovalCard object="opportunity" recordId="r1" />);
    expect(await screen.findByRole('button', { name: en.approval.submit })).toBeEnabled();
    expect(await screen.findByText('Welcome new account')).toBeInTheDocument();
  });

  it('shows the empty states', async () => {
    as([]);
    approval();
    renderApp(<RecordApprovalCard object="opportunity" recordId="r1" />);
    expect(await screen.findByText(en.approval.noProcess)).toBeInTheDocument();
    expect(await screen.findByText(en.approval.noRuns)).toBeInTheDocument();
  });

  it('leaves the runs out without the workflows flag', async () => {
    as([]);
    approval({ runsForbidden: true });
    renderApp(<RecordApprovalCard object="opportunity" recordId="r1" />);
    await screen.findByText(en.approval.noProcess);
    await waitFor(() => expect(screen.queryByText(en.approval.noRuns)).not.toBeInTheDocument());
  });

  it('disables submit on a deleted record', async () => {
    as([]);
    approval({ processes: [{ id: 'p1', object: 'opportunity', name: 'Discount sign-off', steps: [{}] }] });
    renderApp(<RecordApprovalCard object="opportunity" recordId="r1" readOnly />);
    expect(await screen.findByRole('button', { name: en.approval.submit })).toBeDisabled();
  });
});

describe('gamification targets', () => {
  const lists = () => server.use(http.get('/api/v1/gamification/targets', () => json([])), http.get('/api/v1/members/directory', () => json([])));

  it('hides the admin action without REVENUE_ADMIN', async () => {
    as(['WORKSPACE']);
    lists();
    renderApp(<TargetsAdminCard />);
    await waitFor(() => expect(screen.queryByRole('button', { name: en.gamification.newTarget })).not.toBeInTheDocument());
  });

  it('shows the new target action to a revenue admin', async () => {
    as(['REVENUE_ADMIN']);
    lists();
    renderApp(<TargetsAdminCard />);
    expect(await screen.findByRole('button', { name: new RegExp(en.gamification.newTarget, 'i') })).toBeInTheDocument();
  });
});
