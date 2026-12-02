import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { setAccessToken } from '@/lib/api';
import { server } from '@/test/msw';
import { messages, renderApp } from '@/test/render';
import access from '../../../messages/en/access.json';
import approvals from '../../../messages/en/approvals.json';
import community from '../../../messages/en/community.json';
import sandboxes from '../../../messages/en/sandboxes.json';
import settingsNav from '../../../messages/en/settingsNav.json';
import usage from '../../../messages/en/usage.json';
import billing from '../../../messages/en/billing.json';
import w20b from '../../../messages/en/w20b.json';
import wsettings from '../../../messages/en/wsettings.json';
import frW from '../../../messages/fr/w20b.json';
import pcmW from '../../../messages/pcm/w20b.json';
import { CommunityAdminPage } from '../community/admin-community';
import { SandboxesPage } from '../sandboxes/sandboxes-page';
import { ApprovalProcessesPage, describeFilter } from '../workflows/approvals-pages';
import { GeneralPage } from './general/general-page';
import { LabPage } from './lab/lab-page';
import { MembersPage } from './members/members-page';
import { TeamsPage } from './members/teams-page';
import { RolesPage } from './roles/roles-page';
import { SecurityPage } from './security/security-page';
import { bytesLabel, UsagePage } from './usage/usage-page';
import { agoLabel, dateLabel } from './ws-ui';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/acme/settings/general', useParams: () => ({ tenant: 'acme' }) };
});

const msgs = { ...messages, access, approvals, billing, community, sandboxes, settingsNav, usage, w20b, wsettings };

beforeEach(() => {
  setAccessToken(null);
  server.use(
    http.post('/api/v1/auth/refresh', () => new HttpResponse(null, { status: 401 })),
    http.get('/api/v1/admin/access', () => HttpResponse.json({ data: { isInstanceAdmin: false } })),
  );
});

const ok = (data: unknown) => HttpResponse.json({ data });
const DAY = 86_400_000;
const iso = (ago: number) => new Date(Date.now() - ago).toISOString();
const member = (o: Record<string, unknown>) => ({ id: 'm', userId: 'u', email: 'a@acme.test', name: 'A', status: 'active', roleIds: ['r1'], attributes: {}, lastActiveAt: null, twoFactor: false, teamNames: [], ...o });

describe('translations', () => {
  const keys = (o: unknown, p = ''): string[] => (o && typeof o === 'object' ? Object.entries(o).flatMap(([k, v]) => keys(v, `${p}${k}.`)) : [p]);
  it('has the same keys in en, fr and pcm', () => {
    expect(keys(frW).sort()).toEqual(keys(w20b).sort());
    expect(keys(pcmW).sort()).toEqual(keys(w20b).sort());
  });
});

describe('workspace helpers', () => {
  it('words a last-active time and a date', () => {
    const labels = { now: 'Just now', min: (n: number) => `${n} min ago`, hour: (n: number) => `${n} h ago`, day: (n: number) => `${n} d ago` };
    const now = Date.parse('2026-11-30T12:00:00Z');
    expect(agoLabel('2026-11-30T11:59:40Z', now, labels, 'en')).toBe('Just now');
    expect(agoLabel('2026-11-30T11:40:00Z', now, labels, 'en')).toBe('20 min ago');
    expect(agoLabel('2026-11-30T07:00:00Z', now, labels, 'en')).toBe('5 h ago');
    expect(agoLabel('2026-11-27T12:00:00Z', now, labels, 'en')).toBe('3 d ago');
    expect(agoLabel(null, now, labels, 'en')).toBe('');
    expect(dateLabel('2026-03-03T10:00:00Z', 'en')).toBe('3 Mar 2026');
  });
  it('prints storage sizes', () => {
    expect(bytesLabel(0, 'en')).toBe('0 B');
    expect(bytesLabel(2048, 'en')).toBe('2 KB');
    expect(bytesLabel(18.4 * 1024 ** 3, 'en')).toBe('18.4 GB');
  });
  it('flattens an approval filter into lines', () => {
    expect(describeFilter({ and: [{ discount: { gt: 10 } }, { amount: { gte: 5000000 } }] })).toEqual([
      { field: 'discount', op: 'gt', value: '10' }, { field: 'amount', op: 'gte', value: '5000000' },
    ]);
    expect(describeFilter(undefined)).toEqual([]);
  });
});

describe('general', () => {
  const ws = { id: '0123456789abcdef0123456789abcdef', name: 'Acme', slug: 'acme', logoUrl: null, defaultLocale: 'en', defaultCurrency: 'NGN', defaultTimeZone: 'Africa/Lagos', trashRetentionDays: 14, embedAllowlist: [], languages: [{ code: 'en', name: 'English' }], region: 'ng', createdAt: '2026-03-03T10:00:00Z' };
  const base = [
    http.get('/api/v1/workspace', () => ok(ws)),
    http.get('/api/v1/workspace/owner', () => ok({ isOwner: true, memberId: 'm1' })),
    http.get('/api/v1/workspace/domain', () => ok(null)),
    http.get('/api/v1/members/admin', () => ok([member({ id: 'm1', name: 'Ada Owner' })])),
  ];

  it('shows the about card, the sign-in preview and the identity block', async () => {
    server.use(...base);
    renderApp(<GeneralPage />, { msgs });
    expect(await screen.findByText('Sign in to Acme')).toBeTruthy();
    expect(screen.getByText('Lagos, Nigeria')).toBeTruthy();
    expect(screen.getByText('3 Mar 2026')).toBeTruthy();
    expect(screen.getByText('Ada Owner')).toBeTruthy();
    expect(screen.getByText('ws_89abcdef')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Upload logo' })).toBeTruthy();
  });

  it('adds a content language and an embed site, then saves both', async () => {
    let body: Record<string, unknown> | undefined;
    server.use(...base, http.patch('/api/v1/workspace', async ({ request }) => { body = (await request.json()) as Record<string, unknown>; return ok(ws); }));
    renderApp(<GeneralPage />, { msgs });
    await userEvent.click(await screen.findByRole('button', { name: 'Add language' }));
    await userEvent.type(screen.getByLabelText('Code'), 'yo');
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Yorùbá');
    await userEvent.click(screen.getByRole('button', { name: 'Add' }));
    await userEvent.click(screen.getByRole('button', { name: 'Add site' }));
    await userEvent.type(screen.getByLabelText('Sites allowed to embed Kasuwa'), 'https://intranet.acme.test/{Enter}');
    await userEvent.click(await screen.findByRole('tab', { name: '30 days' }));
    await userEvent.click(await screen.findByRole('button', { name: /^Save/ }));
    await waitFor(() => expect(body).toBeTruthy());
    expect(body?.languages).toEqual([{ code: 'en', name: 'English' }, { code: 'yo', name: 'Yorùbá' }]);
    expect(body?.embedAllowlist).toEqual(['https://intranet.acme.test']);
    expect(body?.trashRetentionDays).toBe(30);
  });

  it('shows a connected custom domain with its status', async () => {
    server.use(http.get('/api/v1/workspace/domain', () => ok({ domain: 'crm.acme.test', verified: true, tlsStatus: 'issued', dns: [] })), ...base);
    renderApp(<GeneralPage />, { msgs });
    expect(await screen.findByText('crm.acme.test')).toBeTruthy();
    expect(screen.getByText('Connected')).toBeTruthy();
  });
});

describe('members', () => {
  const roles = [{ id: 'r1', label: 'Admin' }, { id: 'r2', label: 'Sales rep' }];
  const list = [
    member({ id: 'm1', userId: 'u1', name: 'Adaobi Nweke', email: 'adaobi@acme.test', roleIds: ['r2'], lastActiveAt: iso(5 * 60_000), twoFactor: true, teamNames: ['Lagos sales'] }),
    member({ id: 'm2', userId: 'u2', name: 'Tolu Ogunleye', email: 'tolu@acme.test', roleIds: [], lastActiveAt: null, twoFactor: false, teamNames: [] }),
    member({ id: 'm3', userId: 'u3', name: 'Old Timer', email: 'old@acme.test', roleIds: ['r1'], lastActiveAt: iso(20 * DAY), twoFactor: false, teamNames: ['Ghana desk'] }),
    member({ id: 'm4', userId: 'u4', name: 'Gone Away', email: 'gone@acme.test', status: 'suspended' }),
  ];
  const base = () => server.use(
    http.get('/api/v1/members/admin', () => ok(list)),
    http.get('/api/v1/roles', () => ok(roles)),
    http.get('/api/v1/invitations', () => ok([{ id: 'i1', email: 'new@acme.test', roleId: 'r2', status: 'pending', expiresAt: iso(-DAY) }])),
    http.get('/api/v1/security/settings', () => ok({ require2fa: true })),
  );

  it('counts seats, activity, two-factor and people without a role', async () => {
    base();
    renderApp(<MembersPage />, { msgs });
    await screen.findByText('adaobi@acme.test');
    expect(screen.getByText('3 people in this workspace, 1 invite waiting.')).toBeTruthy();
    const stat = (label: string) => screen.getByText(label).parentElement as HTMLElement;
    expect(within(stat('Seats used')).getByText('3')).toBeTruthy();
    expect(within(stat('Signed in this week')).getByText('1')).toBeTruthy();
    expect(within(stat('Two-factor on')).getByText('1 of 3')).toBeTruthy();
    expect(within(stat('Two-factor on')).getByText('Required for everyone')).toBeTruthy();
    expect(within(stat('Without a role')).getByText('Tolu Ogunleye can’t see records')).toBeTruthy();
  });

  it('shows team, last active and 2FA per person and filters by 2FA', async () => {
    base();
    renderApp(<MembersPage />, { msgs });
    const row = (await screen.findByText('adaobi@acme.test')).closest('[role=row]') as HTMLElement;
    expect(within(row).getByText('Lagos sales')).toBeTruthy();
    expect(within(row).getByText('5 min ago')).toBeTruthy();
    expect(within(row).getByText('On')).toBeTruthy();
    expect(screen.queryByText('gone@acme.test')).toBeNull();
    await userEvent.click(screen.getByRole('tab', { name: /Suspended/ }));
    expect(await screen.findByText('Gone Away')).toBeTruthy();
    await userEvent.click(screen.getByRole('tab', { name: /^Members/ }));
    await userEvent.click(screen.getByRole('button', { name: /^2FA/ }));
    await userEvent.click(await screen.findByRole('menuitem', { name: '2FA on' }));
    await waitFor(() => expect(screen.queryByText('old@acme.test')).toBeNull());
    expect(screen.getByText('adaobi@acme.test')).toBeTruthy();
  });

  it('changes a role from the table', async () => {
    base();
    let patched: unknown;
    server.use(http.patch('/api/v1/members/m2/role', async ({ request }) => { patched = await request.json(); return new HttpResponse(null, { status: 204 }); }));
    renderApp(<MembersPage />, { msgs });
    await screen.findByText('tolu@acme.test');
    await userEvent.click(screen.getByRole('combobox', { name: 'Role of Tolu Ogunleye' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Sales rep' }));
    await waitFor(() => expect(patched).toEqual({ roleId: 'r2' }));
  });
});

describe('teams', () => {
  const teams = [
    { id: 't1', name: 'Lagos sales', memberCount: 2, programmeName: 'Sales pipeline', leadUserId: 'u1', userIds: ['u1', 'u2'] },
    { id: 't2', name: 'Collections', memberCount: 0, programmeName: null, leadUserId: null, userIds: [] },
  ];
  const people = [member({ id: 'm1', userId: 'u1', name: 'Adaobi Nweke', teamNames: ['Lagos sales'] }), member({ id: 'm2', userId: 'u2', name: 'Aisha Hassan', teamNames: ['Lagos sales'] }), member({ id: 'm3', userId: 'u3', name: 'Tolu Ogunleye', teamNames: [] })];

  it('shows each team with its lead, size and programme, and warns about people in no team', async () => {
    server.use(http.get('/api/v1/teams', () => ok(teams)), http.get('/api/v1/members/admin', () => ok(people)));
    renderApp(<TeamsPage />, { msgs });
    const card = (await screen.findByRole('region', { name: 'Lagos sales' }));
    expect(within(card).getByText('Lead · Adaobi Nweke')).toBeTruthy();
    expect(within(card).getByText('2 people')).toBeTruthy();
    expect(within(card).getByText('Sales pipeline')).toBeTruthy();
    expect(screen.getByText('2 teams for routing, reporting and forecasts.')).toBeTruthy();
    expect(screen.getByText('1 member isn’t in any team.')).toBeTruthy();
  });

  it('assigns a person without a team', async () => {
    let put: string | undefined;
    server.use(
      http.get('/api/v1/teams', () => ok(teams)), http.get('/api/v1/members/admin', () => ok(people)),
      http.put('/api/v1/teams/:id/members/:userId', ({ params }) => { put = `${params.id}/${params.userId}`; return new HttpResponse(null, { status: 204 }); }),
    );
    renderApp(<TeamsPage />, { msgs });
    await userEvent.click(await screen.findByRole('button', { name: 'Assign them' }));
    await userEvent.click(await screen.findByRole('combobox', { name: 'Team for Tolu Ogunleye' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Collections' }));
    await waitFor(() => expect(put).toBe('t2/u3'));
  });

  it('creates a team', async () => {
    let body: unknown;
    server.use(http.get('/api/v1/teams', () => ok([])), http.get('/api/v1/members/admin', () => ok([])), http.post('/api/v1/teams', async ({ request }) => { body = await request.json(); return ok({ id: 't9', name: 'Ghana desk' }); }));
    renderApp(<TeamsPage />, { msgs });
    await userEvent.click((await screen.findAllByRole('button', { name: 'New team' }))[0]!);
    await userEvent.type(await screen.findByLabelText('Team name'), 'Ghana desk');
    await userEvent.click(screen.getByRole('button', { name: 'Create team' }));
    await waitFor(() => expect(body).toEqual({ name: 'Ghana desk' }));
  });
});

describe('roles', () => {
  const role = (o: Record<string, unknown> = {}) => ({ id: 'r2', label: 'Sales rep', description: 'Own leads and deals', isEditable: true, canReadAll: false, canCreateAll: false, canUpdateAll: false, canSoftDeleteAll: false, canDestroyAll: false, canUpdateSettings: false, accessAllProgrammes: false, isDefault: false, parentRoleId: null, flags: ['EXPORT_CSV'], objectPermissions: [], fieldPermissions: [], ...o });
  const objects = [{ id: 'o1', apiName: 'lead', labelPlural: 'Leads', fields: [] }, { id: 'o2', apiName: 'ticket', labelPlural: 'Tickets', fields: [] }, { id: 'o3', apiName: 'tag', labelPlural: 'Tags', fields: [] }];
  const base = (detail = role()) => server.use(
    http.get('/api/v1/roles', () => ok([role(), role({ id: 'r1', label: 'Admin', isEditable: false })])),
    http.get('/api/v1/roles/hierarchy', () => ok([{ id: 'r2', label: 'Sales rep', memberCount: 12, children: [] }, { id: 'r1', label: 'Admin', memberCount: 1, children: [] }])),
    http.get('/api/v1/roles/flags', () => ok(['EXPORT_CSV', 'IMPORT_CSV', 'FORECAST_ADJUST'])),
    http.get('/api/v1/metadata/objects', () => ok(objects)),
    http.get('/api/v1/roles/:id', () => ok(detail)),
  );

  it('lists roles with counts, groups objects, and hides the rest behind a toggle', async () => {
    base();
    renderApp(<RolesPage />, { msgs });
    expect(await screen.findByText('ROLES · 2')).toBeTruthy();
    expect(await screen.findByText('Own leads and deals', { selector: 'p' })).toBeTruthy();
    expect(screen.getByText('Leads')).toBeTruthy();
    expect(screen.getByText('Tickets')).toBeTruthy();
    expect(screen.queryByText('Tags')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: '+ 1 more objects' }));
    expect(await screen.findByText('Tags')).toBeTruthy();
  });

  it('changes one permission cell and a special ability, then saves everything the role carries', async () => {
    base();
    const puts: Record<string, unknown> = {};
    server.use(
      http.patch('/api/v1/roles/r2', () => new HttpResponse(null, { status: 204 })),
      http.put('/api/v1/roles/r2/flags', async ({ request }) => { puts.flags = await request.json(); return new HttpResponse(null, { status: 204 }); }),
      http.put('/api/v1/roles/r2/object-permissions', async ({ request }) => { puts.objects = await request.json(); return new HttpResponse(null, { status: 204 }); }),
      http.put('/api/v1/roles/r2/field-permissions', async ({ request }) => { puts.fields = await request.json(); return new HttpResponse(null, { status: 204 }); }),
    );
    renderApp(<RolesPage />, { msgs });
    await screen.findByText('Leads');
    expect(screen.queryByText('Unsaved changes')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Leads See: —' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'All records' }));
    await userEvent.click(screen.getByRole('switch', { name: 'Import from CSV' }));
    expect(await screen.findByText('Unsaved changes')).toBeTruthy();
    expect(screen.getByText('Sales rep: permissions, special abilities')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: /^Save/ }));
    await waitFor(() => expect(puts.fields).toEqual([]));
    expect(puts.objects).toEqual([{ objectId: 'o1', canRead: true, canCreate: null, canUpdate: null, canSoftDelete: null, canDestroy: null }]);
    expect(puts.flags).toEqual({ flags: ['EXPORT_CSV', 'IMPORT_CSV'] });
  });

  it('shows a built-in role read-only', async () => {
    base(role({ id: 'r2', isEditable: false }));
    renderApp(<RolesPage />, { msgs });
    await screen.findByText('Leads');
    expect(screen.queryByRole('button', { name: 'Leads See: —' })).toBeNull();
    expect(screen.getAllByText('This is a built-in role and cannot be changed.').length).toBeGreaterThan(0);
  });
});

describe('security policy', () => {
  const settings = { require2fa: false, sessionIdleTimeoutMinutes: null, sessionAbsoluteLifetimeHours: null, passwordPolicy: { minLength: 10, requireUpper: false, requireLower: false, requireDigit: false, requireSymbol: false, historyCount: 5, expiryDays: null }, ipAllowlist: [], ipBypassMemberIds: [], impersonationEnabled: false, ssoRequired: false };
  const base = () => server.use(
    http.get('/api/v1/security/settings', () => ok(settings)),
    http.get('/api/v1/members/admin', () => ok([member({ id: 'm1', twoFactor: true }), member({ id: 'm2' }), member({ id: 'm3' })])),
    http.get('/api/v1/sso/providers', () => ok([{ id: 'p1', kind: 'oidc', name: 'Google Workspace', domains: ['acme.test'], enabled: true }])),
    http.get('/api/v1/approved-domains', () => ok([{ id: 'd1', domain: 'acme.test', verified: true }])),
    http.get('/api/v1/roles', () => ok([{ id: 'r1', label: 'Sales rep' }])),
    http.get('/api/v1/audit/events', () => ok([{ id: 'e1', type: 'security.settings_changed', createdAt: '2026-11-14T10:00:00Z', actor: { name: 'Ada' } }])),
  );

  it('shows sign-in health, providers, domains and recent policy changes', async () => {
    base();
    renderApp(<SecurityPage />, { msgs });
    expect(await screen.findByText('1 of 3 members use two-factor. Everyone else signs in with a password only.')).toBeTruthy();
    expect(screen.getByRole('progressbar', { name: 'Two-factor on' }).getAttribute('aria-valuenow')).toBe('33');
    expect(await screen.findByText('Google Workspace')).toBeTruthy();
    expect((await screen.findAllByText('acme.test')).length).toBeGreaterThan(0);
    expect(await screen.findByText('changed settings')).toBeTruthy();
  });

  it('describes what a change does to people and patches only on save', async () => {
    base();
    let body: Record<string, unknown> | undefined;
    server.use(http.patch('/api/v1/security/settings', async ({ request }) => { body = (await request.json()) as Record<string, unknown>; return ok(settings); }));
    renderApp(<SecurityPage />, { msgs });
    await userEvent.click(await screen.findByRole('switch', { name: 'Require two-factor sign-in' }));
    expect((await screen.findAllByText('2 members set up two-factor at next sign-in.')).length).toBeGreaterThan(0);
    await userEvent.click(screen.getByRole('tab', { name: '12' }));
    expect(screen.getAllByText('New passwords need at least 12 characters.').length).toBeGreaterThan(0);
    await userEvent.click(screen.getByRole('button', { name: /^Save/ }));
    await waitFor(() => expect(body?.require2fa).toBe(true));
    expect(body?.passwordMinLength).toBe(12);
  });

  it('adds an office network and rejects text that is not an address', async () => {
    base();
    let body: Record<string, unknown> | undefined;
    server.use(http.patch('/api/v1/security/settings', async ({ request }) => { body = (await request.json()) as Record<string, unknown>; return ok(settings); }));
    renderApp(<SecurityPage />, { msgs });
    await userEvent.click(await screen.findByRole('button', { name: 'Add address' }));
    await userEvent.type(screen.getByLabelText('Add address'), 'not an ip{Enter}');
    expect(screen.queryByText('not an ip')).toBeNull();
    await userEvent.clear(screen.getByLabelText('Add address'));
    await userEvent.type(screen.getByLabelText('Add address'), '102.89.34.0/24{Enter}');
    expect(await screen.findByText('102.89.34.0/24')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: /^Save/ }));
    await waitFor(() => expect(body?.ipAllowlist).toEqual(['102.89.34.0/24']));
  });
});

describe('usage and billing', () => {
  it('shows real figures, the workspace plan and its invoices', async () => {
    server.use(
      http.get('/api/v1/billing/subscription', () => ok({ plan: { id: 'starter', name: 'Starter', description: '', priceMinor: '2500000', currency: 'NGN', seats: 10, monthlyCredits: 5000 }, status: 'active', periodStart: '2026-11-01T00:00:00Z', periodEnd: '2026-12-01T00:00:00Z' })),
      http.get('/api/v1/billing/plans', () => ok([])),
      http.get('/api/v1/billing/invoices', () => ok([{ id: 'i1', number: 'KSW-2026-00001', kind: 'topup', description: '1,000 credits', amountMinor: '100000', currency: 'NGN', status: 'paid', checkoutUrl: null, issuedAt: '2026-11-02T10:00:00Z', paidAt: '2026-11-02T10:01:00Z' }])),
      http.get('/api/v1/usage/balance', () => ok({ balance: 74000, currency: 'NGN', valueMinor: 7400000, grants: [] })),
      http.get('/api/v1/usage/summary', () => ok({ byKind: [{ kind: 'ai_tokens', quantity: '90', credits: '74000', events: '12' }], byMember: [{ member_id: 'm1', credits: '5000', events: '2' }] })),
      http.get('/api/v1/usage/limits', () => ok([{ id: 'l1', kind: 'quota', metric: 'ai_tokens', subjectType: 'tenant', windowUnit: 'month', maxValue: 100000 }])),
      http.get('/api/v1/usage/overview', () => ok({ members: 7, invited: 2, storageBytes: 18.4 * 1024 ** 3, emails: 120, chats: 40, periodStart: '2026-11-01' })),
      http.get('/api/v1/members/admin', () => ok([member({ id: 'm1', name: 'Aisha Hassan' })])),
    );
    renderApp(<UsagePage />, { msgs });
    expect(await screen.findByText('18.4 GB')).toBeTruthy();
    expect(await screen.findByText('Starter')).toBeTruthy();
    expect(await screen.findByText(/KSW-2026-00001/)).toBeTruthy();
    expect(screen.getByText('2 invites waiting')).toBeTruthy();
    expect(screen.getByText('Aisha Hassan')).toBeTruthy();
    const meter = screen.getByRole('meter', { name: 'ai_tokens' });
    expect(meter.getAttribute('aria-valuenow')).toBe('74');
    expect(screen.getByTestId('balance').textContent).toBe('74,000');
    expect(screen.queryByText(/₦1,450/)).toBeNull();
  });
});

describe('sandboxes', () => {
  const sandbox = { id: 's1', name: 'QA sandbox', status: 'DRAFT', maskedSample: true, createdAt: '2026-11-20T10:00:00Z', deployedAt: null, diff: { changes: [{ collection: 'roles', key: 'Finance', op: 'create', destructive: false }, { collection: 'views', key: 'Pipeline', op: 'update', destructive: false }], summary: { create: 1, update: 1, delete: 0 }, isEmpty: false } };
  it('lists a sandbox with its changes and deploys it after confirmation', async () => {
    let deployed: unknown;
    server.use(
      http.get('/api/v1/workspace', () => ok({ name: 'Acme' })),
      http.get('/api/v1/sandboxes', () => ok([sandbox, { ...sandbox, id: 's0', name: 'Old one', status: 'DEPLOYED', deployedAt: '2026-11-12T10:00:00Z' }])),
      http.post('/api/v1/sandboxes/s1/deploy', async ({ request }) => { deployed = await request.json(); return ok({ applied: ['a', 'b'], skipped: [], sampleRecords: 0 }); }),
    );
    renderApp(<SandboxesPage />, { msgs });
    expect(await screen.findByText('Deploy QA sandbox → Acme')).toBeTruthy();
    expect(screen.getByText('2 changes ready')).toBeTruthy();
    expect(screen.getByText('Finance')).toBeTruthy();
    expect(screen.getByText('1 to add, 1 to update, 0 only here. Nothing is deleted.')).toBeTruthy();
    expect(screen.getByText('Old one', { exact: false })).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Deploy 2 changes' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Deploy' }));
    await waitFor(() => expect(deployed).toEqual({ includeSample: true }));
  });
  it('says so when there is nothing to compare', async () => {
    server.use(http.get('/api/v1/workspace', () => ok({ name: 'Acme' })), http.get('/api/v1/sandboxes', () => ok([])));
    renderApp(<SandboxesPage />, { msgs });
    expect(await screen.findByText('No sandboxes yet')).toBeTruthy();
    expect(screen.getByText('Nothing has been deployed yet.')).toBeTruthy();
  });
});

describe('approvals', () => {
  const proc = { id: 'a1', object: 'opportunity', name: 'Discount above 10% on deals', entryCriteria: { and: [{ discount: { gt: 10 } }] }, steps: [
    { id: 's1', approvers: [{ type: 'manager' }], mode: 'any', order: 'parallel', escalateAfterHours: 24 },
    { id: 's2', approvers: [{ type: 'role', id: 'r1' }, { type: 'user', id: 'm9' }], mode: 'any', order: 'parallel' },
  ] };
  it('shows when a process starts, who approves in order, and what waits for you', async () => {
    server.use(
      http.get('/api/v1/approval-processes', () => ok([proc])),
      http.get('/api/v1/approvals/inbox', () => ok([{ id: 'w1', processName: proc.name, object: 'opportunity', recordId: 'x', recordLabel: 'Eko Bottling', submitterName: 'Adaobi Nweke', submittedAt: iso(1000), stepIndex: 0 }])),
      http.get('/api/v1/members/admin', () => ok([member({ id: 'm9', name: 'Bisi Akande' })])),
      http.get('/api/v1/roles', () => ok([{ id: 'r1', label: 'Finance' }])),
    );
    renderApp(<ApprovalProcessesPage />, { msgs });
    expect(await screen.findByRole('heading', { name: 'Discount above 10% on deals' })).toBeTruthy();
    expect(screen.getByText('is more than')).toBeTruthy();
    expect(screen.getByText('Owner’s manager')).toBeTruthy();
    expect(await screen.findByText('Finance')).toBeTruthy();
    expect(await screen.findByText('Bisi Akande')).toBeTruthy();
    expect(screen.getByText('If nobody answers in 24 h it escalates')).toBeTruthy();
    expect(await screen.findByText('Eko Bottling')).toBeTruthy();
  });
});

describe('approvals: removing and editing a process', () => {
  const proc = { id: 'a1', object: 'opportunity', name: 'Big discount', steps: [{ id: 's1', approvers: [{ type: 'role', id: 'r1' }], mode: 'any', order: 'parallel' }] };
  it('deletes the process after a confirmation', async () => {
    let deleted = false;
    server.use(
      http.get('/api/v1/approval-processes', () => ok(deleted ? [] : [proc])),
      http.delete('/api/v1/approval-processes/a1', () => { deleted = true; return new HttpResponse(null, { status: 204 }); }),
      http.get('/api/v1/approvals/inbox', () => ok([])),
      http.get('/api/v1/members/admin', () => ok([])),
      http.get('/api/v1/roles', () => ok([{ id: 'r1', label: 'Finance' }])),
    );
    renderApp(<ApprovalProcessesPage />, { msgs });
    await userEvent.click(await screen.findByRole('button', { name: 'Delete process' }));
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete process' }));
    await waitFor(() => expect(deleted).toBe(true));
    expect(await screen.findByText('No approval processes yet')).toBeTruthy();
  });

  it('lets the builder pick approvers from members and roles instead of typing ids', async () => {
    server.use(
      http.get('/api/v1/approval-processes', () => ok([proc])),
      http.get('/api/v1/approvals/inbox', () => ok([])),
      http.get('/api/v1/members/admin', () => ok([member({ id: 'm9', userId: 'u9', name: 'Bisi Akande' })])),
      http.get('/api/v1/roles', () => ok([{ id: 'r1', label: 'Finance' }])),
      http.get('/api/v1/teams', () => ok([])),
      http.get('/api/v1/metadata/objects', () => ok([{ apiName: 'opportunity', labelSingular: 'Deal', isActive: true }])),
    );
    renderApp(<ApprovalProcessesPage />, { msgs });
    await userEvent.click(await screen.findByRole('button', { name: 'Edit process' }));
    expect(await screen.findByRole('combobox', { name: 'User, role or queue id' })).toBeTruthy();
    expect(screen.queryByRole('textbox', { name: 'User, role or queue id' })).toBeNull();
  });
});

describe('community moderation', () => {
  it('approves a waiting post and switches review on for a category', async () => {
    let approved = false;
    let patched: unknown;
    server.use(
      http.get('/api/v1/community/moderation-queue', () => ok({ topics: [{ id: 't1', title: 'How do I connect WhatsApp?', body: 'Template list is empty', status: 'PENDING', author: 'Femi Oluwole', flagCount: 0, createdAt: iso(2 * 3600_000) }], replies: [{ id: 'r1', body: 'Call me on 0803', status: 'PUBLISHED', author: 'Zainab', flagCount: 2, createdAt: iso(60_000) }] })),
      http.get('/api/v1/records/communityCategory', () => ok([{ id: 'c1', name: 'Billing', requiresModeration: false }])),
      http.get('/api/v1/roles', () => ok([{ id: 'r9', label: 'Moderator', flags: ['COMMUNITY_MODERATE'] }])),
      http.get('/api/v1/members/admin', () => ok([member({ id: 'm1', name: 'Aisha Hassan', roleIds: ['r9'] })])),
      http.post('/api/v1/community/topics/t1/approve', () => { approved = true; return ok({}); }),
      http.patch('/api/v1/records/communityCategory/c1', async ({ request }) => { patched = await request.json(); return ok({}); }),
    );
    renderApp(<CommunityAdminPage />, { msgs });
    expect(await screen.findByText('Femi Oluwole')).toBeTruthy();
    expect(screen.getByRole('tab', { name: /Reported/ }).textContent).toContain('1');
    expect(await screen.findByText('Aisha Hassan')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(approved).toBe(true));
    await userEvent.click(await screen.findByRole('switch', { name: 'Review posts in Billing' }));
    await waitFor(() => expect(patched).toEqual({ requiresModeration: true }));
    await userEvent.click(screen.getByRole('tab', { name: /Reported/ }));
    expect(await screen.findByText('Zainab')).toBeTruthy();
  });
});

describe('lab', () => {
  it('shows the warning and one card per flag', async () => {
    server.use(http.get('/api/v1/workspace/lab', () => ok([{ key: 'ai-record-summaries', label: 'AI record summaries', description: 'A summary', enabled: true }, { key: 'kanban-wip-limits', label: 'Kanban limits', description: 'Limits', enabled: false }])));
    renderApp(<LabPage />, { msgs });
    expect(await screen.findByText('Lab features can change or be removed without notice.')).toBeTruthy();
    expect(await screen.findByText('1 of 2 features are on.')).toBeTruthy();
    expect(screen.getAllByRole('switch')).toHaveLength(2);
  });
});
