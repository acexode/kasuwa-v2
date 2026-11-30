import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { renderApp, messages } from '@/test/render';
import { server } from '@/test/msw';
import { setAccessToken } from '@/lib/api';
import dataModel from '../../../messages/en/dataModel.json';
import wsettings from '../../../messages/en/wsettings.json';
import fr from '../../../messages/fr/wsettings.json';
import pcm from '../../../messages/pcm/wsettings.json';
import { relationEdges, layoutBoxes } from '../data-model/overview-page';
import type { AdminObject } from '../data-model/admin-model';
import { AdminPage } from './admin/admin-page';
import { CommunicationPage } from './communication/communication-page';
import { GeneralPage } from './general/general-page';
import { LabPage } from './lab/lab-page';
import { MemberDetailPage } from './members/member-detail-page';
import { LegalPage } from './privacy/legal-page';
import { AssignmentTab } from './roles/assignment-tab';
import { getSettingsPages } from './nav/registry';
import './nav/pages';
import './workspace-pages';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/', useParams: () => ({ tenant: 'acme' }) };
});

const msgs = { ...messages, wsettings, dataModel, accounts: { domains: { title: 'Sending domains' } } };

beforeEach(() => {
  setAccessToken(null);
  server.use(
    http.post('/api/v1/auth/refresh', () => new HttpResponse(null, { status: 401 })),
    http.get('/api/v1/admin/access', () => HttpResponse.json({ data: { isInstanceAdmin: false } })),
  );
});

const ws = { name: 'Acme', slug: 'acme', logoUrl: null, defaultLocale: 'en', defaultCurrency: 'NGN', defaultTimeZone: 'Africa/Lagos', trashRetentionDays: 30, embedAllowlist: [] };

describe('general settings', () => {
  it('shows the save bar once a field changes and patches the workspace', async () => {
    let body: Record<string, unknown> | undefined;
    server.use(
      http.get('/api/v1/workspace', () => HttpResponse.json({ data: ws })),
      http.get('/api/v1/workspace/owner', () => HttpResponse.json({ data: { isOwner: false } })),
      http.get('/api/v1/workspace/domain', () => HttpResponse.json({ data: null })),
      http.patch('/api/v1/workspace', async ({ request }) => { body = (await request.json()) as Record<string, unknown>; return HttpResponse.json({ data: ws }); }),
    );
    renderApp(<GeneralPage />, { msgs });
    const name = await screen.findByLabelText('Workspace name');
    expect(screen.queryByText('Unsaved changes')).toBeNull();
    await userEvent.clear(name);
    await userEvent.type(name, 'Acme Ltd');
    expect(await screen.findByText('Unsaved changes')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(body?.name).toBe('Acme Ltd'));
  });

  it('only offers workspace deletion to the owner, and needs the address retyped', async () => {
    let deleted: unknown;
    server.use(
      http.get('/api/v1/workspace', () => HttpResponse.json({ data: ws })),
      http.get('/api/v1/workspace/owner', () => HttpResponse.json({ data: { isOwner: true } })),
      http.get('/api/v1/workspace/domain', () => HttpResponse.json({ data: null })),
      http.post('/api/v1/workspace/delete', async ({ request }) => { deleted = await request.json(); return new HttpResponse(null, { status: 204 }); }),
    );
    renderApp(<GeneralPage />, { msgs });
    await userEvent.click(await screen.findByRole('button', { name: 'Delete this workspace' }));
    const confirm = await screen.findByRole('button', { name: 'Delete workspace' });
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
    await userEvent.type(screen.getByLabelText('Confirmation text'), 'acme');
    await waitFor(() => expect((confirm as HTMLButtonElement).disabled).toBe(false));
    await userEvent.click(confirm);
    await waitFor(() => expect(deleted).toEqual({ confirm: 'acme' }));
  });

  it('hides the delete button from non-owners', async () => {
    server.use(
      http.get('/api/v1/workspace', () => HttpResponse.json({ data: ws })),
      http.get('/api/v1/workspace/owner', () => HttpResponse.json({ data: { isOwner: false } })),
      http.get('/api/v1/workspace/domain', () => HttpResponse.json({ data: null })),
    );
    renderApp(<GeneralPage />, { msgs });
    expect(await screen.findByText('Only the workspace owner can delete the workspace.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Delete this workspace' })).toBeNull();
  });
});

describe('lab', () => {
  it('toggles a workspace feature', async () => {
    let put: unknown;
    server.use(
      http.get('/api/v1/workspace/lab', () => HttpResponse.json({ data: [{ key: 'kanban-wip-limits', label: 'Kanban WIP limits', description: 'Limits', enabled: false }] })),
      http.put('/api/v1/workspace/lab/kanban-wip-limits', async ({ request }) => { put = await request.json(); return HttpResponse.json({ data: [] }); }),
    );
    renderApp(<LabPage />, { msgs });
    await userEvent.click(await screen.findByRole('switch', { name: 'Kanban WIP limits' }));
    await waitFor(() => expect(put).toEqual({ enabled: true }));
  });
});

describe('privacy and legal', () => {
  it('saves policy links', async () => {
    let put: Record<string, unknown> | undefined;
    server.use(
      http.get('/api/v1/workspace/legal', () => HttpResponse.json({ data: { privacyPolicyUrl: null, termsUrl: null, dpaContactEmail: null, dataProcessingRegion: null, dpaAcceptedAt: null, dpaAcceptedBy: null } })),
      http.put('/api/v1/workspace/legal', async ({ request }) => { put = (await request.json()) as Record<string, unknown>; return HttpResponse.json({ data: {} }); }),
    );
    renderApp(<LegalPage />, { msgs });
    await userEvent.type(await screen.findByLabelText('Privacy policy URL'), 'https://acme.test/privacy');
    await userEvent.click(await screen.findByRole('button', { name: 'Save' }));
    await waitFor(() => expect(put?.privacyPolicyUrl).toBe('https://acme.test/privacy'));
    expect(put?.termsUrl).toBeNull();
  });
});

describe('communication', () => {
  it('creates an unsubscribe topic and blocks an address', async () => {
    let topic: unknown;
    let blocked: unknown;
    server.use(
      http.get('/api/v1/sending-domains', () => HttpResponse.json({ data: [] })),
      http.get('/api/v1/campaigns/topics', () => HttpResponse.json({ data: [{ id: 't1', name: 'News', description: null }] })),
      http.get('/api/v1/campaigns/suppressions', () => HttpResponse.json({ data: [{ email: 'gone@x.test', reason: 'unsubscribe', created_at: '2026-01-01T00:00:00Z' }] })),
      http.get('/api/v1/campaigns/topic-unsubscribes', () => HttpResponse.json({ data: [] })),
      http.post('/api/v1/campaigns/topics', async ({ request }) => { topic = await request.json(); return HttpResponse.json({ data: { id: 't2' } }, { status: 201 }); }),
      http.post('/api/v1/campaigns/suppressions', async ({ request }) => { blocked = await request.json(); return HttpResponse.json({ data: {} }, { status: 201 }); }),
    );
    renderApp(<CommunicationPage />, { msgs });
    await userEvent.click(await screen.findByRole('tab', { name: 'Unsubscribe topics' }));
    expect(await screen.findByText('News')).toBeTruthy();
    await userEvent.type(screen.getByLabelText('Name'), 'Offers');
    await userEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(topic).toEqual({ name: 'Offers' }));
    await userEvent.click(screen.getByRole('tab', { name: 'Unsubscribers' }));
    expect(await screen.findByText('gone@x.test')).toBeTruthy();
    await userEvent.type(screen.getByLabelText('Email address'), 'spam@x.test');
    await userEvent.click(screen.getByRole('button', { name: 'Block address' }));
    await waitFor(() => expect(blocked).toEqual({ email: 'spam@x.test' }));
  });
});

describe('admin panel', () => {
  it('refuses people who are not instance admins', async () => {
    renderApp(<AdminPage />, { msgs });
    expect(await screen.findByText('Only instance administrators can open this page.')).toBeTruthy();
  });

  it('shows health to instance admins', async () => {
    server.use(
      http.get('/api/v1/admin/access', () => HttpResponse.json({ data: { isInstanceAdmin: true } })),
      http.get('/api/v1/admin/health', () => HttpResponse.json({ data: { status: 'ok', uptimeSeconds: 3700, nodeVersion: 'v22', environment: 'test', tenants: 4, users: 9, indicators: [{ id: 'database', label: 'Database', status: 'ok', latencyMs: 3 }] } })),
    );
    renderApp(<AdminPage />, { msgs });
    expect(await screen.findByText('Database')).toBeTruthy();
    expect(screen.getByText('1h 1m')).toBeTruthy();
  });
});

describe('member detail', () => {
  it('shows the role flags and changes the role', async () => {
    let patched: unknown;
    server.use(
      http.get('/api/v1/members/admin', () => HttpResponse.json({ data: [{ id: 'm1', userId: 'u1', email: 'ada@acme.test', name: 'Ada', status: 'active', roleIds: ['r1'], attributes: {} }] })),
      http.get('/api/v1/roles', () => HttpResponse.json({ data: [{ id: 'r1', label: 'Admin' }, { id: 'r2', label: 'Member' }] })),
      http.get('/api/v1/roles/r1', () => HttpResponse.json({ data: { id: 'r1', label: 'Admin', flags: ['SECURITY'] } })),
      http.patch('/api/v1/members/m1/role', async ({ request }) => { patched = await request.json(); return new HttpResponse(null, { status: 204 }); }),
    );
    renderApp(<MemberDetailPage memberId="m1" />, { msgs });
    expect(await screen.findByText('SECURITY')).toBeTruthy();
    await userEvent.click(screen.getByRole('combobox', { name: 'Role' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Member' }));
    await waitFor(() => expect(patched).toEqual({ roleId: 'r2' }));
  });
});

describe('role assignment', () => {
  it('lists holders of the role', async () => {
    server.use(http.get('/api/v1/members/admin', () => HttpResponse.json({ data: [
      { id: 'm1', userId: 'u1', email: 'ada@acme.test', name: 'Ada', status: 'active', roleIds: ['r1'], attributes: {} },
      { id: 'm2', userId: 'u2', email: 'bo@acme.test', name: 'Bo', status: 'active', roleIds: ['r2'], attributes: {} },
    ] })));
    renderApp(<AssignmentTab roleId="r1" />, { msgs: { ...msgs, wsettings: { ...wsettings } } });
    expect(await screen.findByText('Ada')).toBeTruthy();
    expect(screen.queryByText('Bo')).toBeNull();
  });
});

describe('data model overview', () => {
  const obj = (apiName: string, fields: AdminObject['fields'] = []): AdminObject => ({ id: apiName, apiName, labelSingular: apiName, labelPlural: apiName, isCustom: false, isActive: true, fields });
  it('draws one edge per relation field to a listed object and ignores self relations', () => {
    const f = (target: string): AdminObject['fields'][number] => ({ id: target, apiName: target, label: `to ${target}`, type: 'RELATION', isActive: true, isCustom: false, settings: {}, relation: { targetObject: target } });
    const edges = relationEdges([obj('person', [f('company'), f('person'), f('ghost')]), obj('company')]);
    expect(edges).toEqual([{ from: 'person', to: 'company', field: 'to company' }]);
  });
  it('lays boxes out on a four-column grid', () => {
    const pos = layoutBoxes(['a', 'b', 'c', 'd', 'e']);
    expect(pos.get('a')!.y).toBe(pos.get('d')!.y);
    expect(pos.get('e')!.y).toBeGreaterThan(pos.get('a')!.y);
    expect(pos.get('b')!.x).toBeGreaterThan(pos.get('a')!.x);
  });
});

describe('settings registry and catalogs', () => {
  it('registers every workspace page with a path', () => {
    const pages = getSettingsPages('acme');
    const ids = pages.map((p) => p.id);
    for (const id of ['layout', 'communication', 'translations', 'legal', 'lab']) expect(ids).toContain(id);
    expect(pages.find((p) => p.id === 'lab')?.href('acme')).toBe('/acme/settings/lab');
    expect(ids).not.toContain('admin'); // only appears for instance admins
  });

  const keys = (o: unknown, prefix = ''): string[] =>
    Object.entries(o as Record<string, unknown>).flatMap(([k, v]) => (v && typeof v === 'object' ? keys(v, `${prefix}${k}.`) : [`${prefix}${k}`]));
  it('keeps en, fr and pcm in step', () => {
    expect(keys(fr).sort()).toEqual(keys(wsettings).sort());
    expect(keys(pcm).sort()).toEqual(keys(wsettings).sort());
  });
});
