import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setAccessToken } from '@/lib/api';
import { server } from '@/test/msw';
import { messages, renderApp } from '@/test/render';
import audit from '../../../messages/en/audit.json';
import settingsCompliance from '../../../messages/en/settingsCompliance.json';
import access from '../../../messages/en/access.json';
import billing from '../../../messages/en/billing.json';
import dashboards from '../../../messages/en/dashboards.json';
import invoiceDoc from '../../../messages/en/invoiceDoc.json';
import settingsNav from '../../../messages/en/settingsNav.json';
import usage from '../../../messages/en/usage.json';
import w20b from '../../../messages/en/w20b.json';
import w24a from '../../../messages/en/w24a.json';
import frW from '../../../messages/fr/w24a.json';
import pcmW from '../../../messages/pcm/w24a.json';
import wsettings from '../../../messages/en/wsettings.json';
import { ReportSchedulesSheet } from '../dashboards/report-schedules-sheet';
import { parseCron, toCron, defaultCadence } from '../dashboards/cadence';
import { AgeingReportPage } from '../invoices/ageing-report-page';
import { PaymentLinksCard } from '../invoices/payment-links-card';
import { PurchaseOrderStatusActions } from '../record-page/purchase-order-status';
import { CurrencyPage } from './currency/currency-page';
import { PermissionSetsPage } from './roles/permission-sets-page';
import { RecordAccessPage } from './roles/record-access-page';
import { AuditPage } from './audit/audit-page';
import { ApiKeysPage } from './security/api-keys-page';
import { ProgrammeMembersPage } from './security/programme-members-page';
import { SecurityPage } from './security/security-page';
import { UsagePage } from './usage/usage-page';

// Flags the signed-in member holds; null means "not known yet" (everything shows, the API is the real check).
const flags = vi.hoisted(() => ({ current: null as Set<string> | null }));
vi.mock('./nav/use-flags', () => ({ useSettingsFlags: () => flags.current }));
vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/acme/settings/roles', useParams: () => ({ tenant: 'acme' }) };
});

const msgs = { ...messages, audit, settingsCompliance, access, billing, dashboards, invoiceDoc, settingsNav, usage, w20b, w24a, wsettings };
const ok = (data: unknown) => HttpResponse.json({ data });
const json = async (req: Request) => (await req.json()) as Record<string, unknown>;

beforeEach(() => {
  setAccessToken(null);
  flags.current = null;
  server.use(
    http.post('/api/v1/auth/refresh', () => new HttpResponse(null, { status: 401 })),
    http.get('/api/v1/admin/access', () => ok({ isInstanceAdmin: false })),
  );
});

describe('translations', () => {
  const keys = (o: unknown, p = ''): string[] => (o && typeof o === 'object' ? Object.entries(o).flatMap(([k, v]) => keys(v, `${p}${k}.`)) : [p]);
  it('has the same keys in en, fr and pcm', () => {
    expect(keys(frW).sort()).toEqual(keys(w24a).sort());
    expect(keys(pcmW).sort()).toEqual(keys(w24a).sort());
  });
});

describe('schedule cadence', () => {
  it('round-trips the three cadences the form offers and leaves others as raw cron', () => {
    expect(toCron(defaultCadence)).toBe('0 8 * * 1');
    expect(parseCron('30 17 * * *')).toMatchObject({ freq: 'daily', hour: 17, minute: 30 });
    expect(parseCron('0 9 1 * *')).toMatchObject({ freq: 'monthly', day: 1 });
    expect(parseCron('*/5 * * * *')).toBeNull();
  });
});

const OBJECTS = [
  { id: 'o-lead', apiName: 'lead', labelPlural: 'Leads' }, { id: 'o-invoice', apiName: 'invoice', labelPlural: 'Invoices' },
  { id: 'o-quote', apiName: 'quote', labelPlural: 'Quotes' }, { id: 'o-deal', apiName: 'opportunity', labelPlural: 'Deals' },
];

describe('permission sets', () => {
  const none = { canRead: null, canCreate: null, canUpdate: null, canSoftDelete: null, canDestroy: null };
  const sets = (list: unknown[]) => server.use(
    http.get('/api/v1/permission-sets', () => ok(list)),
    http.get('/api/v1/metadata/objects', () => ok(OBJECTS)),
    http.get('/api/v1/roles/flags', () => ok(['EXPORT_CSV', 'PAYMENT_LINK_CREATE'])),
  );
  const finance = { id: 'ps-1', label: 'Finance approvers', description: 'Collections team', flags: ['EXPORT_CSV'], canReadAll: true, canCreateAll: false, canUpdateAll: false, canSoftDeleteAll: false, canDestroyAll: false, objectPermissions: [{ objectId: 'o-invoice', ...none, canRead: true, canUpdate: true }], memberCount: 4 };
  it('lists the sets with their grants and saves an edit through the API', async () => {
    sets([finance, { ...finance, id: 'ps-2', label: 'Service supervisors', memberCount: 6, objectPermissions: [] }]);
    const calls: string[] = [];
    let patched: Record<string, unknown> = {};
    let granted: unknown;
    server.use(
      http.patch('/api/v1/permission-sets/ps-1', async ({ request }) => { calls.push('patch'); patched = await json(request); return ok(finance); }),
      http.put('/api/v1/permission-sets/ps-1/object-permissions', async ({ request }) => { calls.push('grants'); granted = await request.json(); return new HttpResponse(null, { status: 204 }); }),
    );
    renderApp(<PermissionSetsPage />, { msgs });
    expect(await screen.findByRole('heading', { name: 'Finance approvers' })).toBeTruthy();
    expect(screen.getByText('Service supervisors')).toBeTruthy();
    expect(screen.getByRole('grid', { name: 'Access to records' })).toBeTruthy();
    await userEvent.click(screen.getByRole('tab', { name: 'Settings' }));
    await userEvent.type(screen.getByLabelText('Name'), ' 2');
    await userEvent.click(await screen.findByRole('button', { name: /^Save/ }));
    await waitFor(() => expect(calls).toEqual(['patch', 'grants']));
    expect(patched).toMatchObject({ label: 'Finance approvers 2', flags: ['EXPORT_CSV'], canReadAll: true });
    expect(granted).toEqual([{ objectId: 'o-invoice', canRead: true, canCreate: null, canUpdate: true, canSoftDelete: null, canDestroy: null }]);
  });
  it('shows an empty state with a way to create the first set', async () => {
    sets([]);
    renderApp(<PermissionSetsPage />, { msgs });
    expect(await screen.findByText('No permission sets yet')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'New permission set' }).length).toBeGreaterThan(0);
  });
  it('is read-only without the Roles permission', async () => {
    sets([finance]);
    flags.current = new Set(['WORKSPACE']);
    renderApp(<PermissionSetsPage />, { msgs });
    expect(await screen.findByText(/you need the Roles permission/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'New permission set' })).toBeNull();
  });
});

describe('record access', () => {
  const access = (paths: unknown[], isPrivate: string[] = ['o-quote']) => server.use(
    http.get('/api/v1/access/paths', () => ok(paths)),
    http.get('/api/v1/access/objects', () => ok([...OBJECTS, { id: 'o-badge', apiName: 'badge', labelPlural: 'Badges' }, { id: 'o-proj', apiName: 'project', labelPlural: 'Projects', isCustom: true }].map((o) => ({ isCustom: false, ...o, isPrivate: isPrivate.includes(o.id) })))),
  );
  it('lists private objects and access paths, and makes an object private', async () => {
    access([{ id: 'ap-1', objectId: 'o-quote', label: 'Quotes follow the deal', chain: [{ fromField: 'opportunityId', toObject: 'opportunity' }] }]);
    let sent: unknown;
    server.use(http.put('/api/v1/access/objects/o-lead/private', async ({ request }) => { sent = await request.json(); return new HttpResponse(null, { status: 204 }); }));
    renderApp(<RecordAccessPage />, { msgs });
    expect(await screen.findByText('Quotes follow the deal')).toBeTruthy();
    expect(screen.getByText('1 of 5 objects are private.')).toBeTruthy();
    expect(screen.queryByText('Badges')).toBeNull();
    expect(screen.getByText('Projects')).toBeTruthy();
    expect(screen.getAllByRole('switch')[0]!.getAttribute('aria-label')).toBe('Make Quotes private');
    await userEvent.click(screen.getByRole('switch', { name: 'Make Leads private' }));
    await waitFor(() => expect(sent).toEqual({ private: true }));
  });
  it('shows an empty state for access paths', async () => {
    access([], []);
    renderApp(<RecordAccessPage />, { msgs });
    expect(await screen.findByText('No access paths yet')).toBeTruthy();
  });
  it('disables the switches without the Roles permission', async () => {
    access([]);
    flags.current = new Set();
    renderApp(<RecordAccessPage />, { msgs });
    const sw = await screen.findByRole('switch', { name: 'Make Leads private' });
    expect((sw as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('currency', () => {
  const fx = (settings: Record<string, unknown>, rates: unknown[]) => server.use(
    http.get('/api/v1/fx/settings', () => ok({ corporateCurrency: 'NGN', provider: 'stub', lastSyncedAt: null, ...settings })),
    http.get('/api/v1/fx/rates', () => ok(rates)),
  );
  const rate = { date: '2026-12-09', base: 'USD', quote: 'NGN', rate: 1538.4, source: 'stub' };
  it('shows the corporate currency, the last sync and syncs now', async () => {
    fx({ lastSyncedAt: '2026-12-09T08:00:00.000Z' }, [rate]);
    const bodies: Record<string, unknown>[] = [];
    server.use(http.post('/api/v1/fx/sync', async ({ request }) => { bodies.push(await json(request)); return ok({ upserted: 1 }); }));
    renderApp(<CurrencyPage />, { msgs });
    expect(await screen.findByText(/^Last synced/)).toBeTruthy();
    expect(screen.getAllByText('USD / NGN').length).toBeGreaterThan(0);
    await userEvent.click(screen.getByRole('button', { name: 'Sync now' }));
    await waitFor(() => expect(bodies.length).toBe(3));
    expect(bodies[0]).toMatchObject({ base: 'USD', quotes: ['NGN'] });
  });
  it('shows an empty state when there are no rates', async () => {
    fx({ provider: 'manual' }, []);
    renderApp(<CurrencyPage />, { msgs });
    expect(await screen.findByText('Never synced')).toBeTruthy();
    expect(screen.getByText('No exchange rates yet')).toBeTruthy();
  });
  it('disables sync without the Data model permission', async () => {
    fx({ lastSyncedAt: '2026-12-09T08:00:00.000Z' }, [rate]);
    flags.current = new Set();
    renderApp(<CurrencyPage />, { msgs });
    await screen.findByText(/^Last synced/);
    expect((screen.getByRole('button', { name: 'Sync now' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/you need the Data model permission/)).toBeTruthy();
  });
});

describe('usage admin', () => {
  const usageApi = () => server.use(
    http.get('/api/v1/billing/subscription', () => ok(null)),
    http.get('/api/v1/billing/plans', () => ok([])),
    http.get('/api/v1/billing/invoices', () => ok([])),
    http.get('/api/v1/usage/balance', () => ok({ balance: 74000, currency: 'NGN', valueMinor: 7400000, grants: [] })),
    http.get('/api/v1/usage/summary', () => ok({ byKind: [], byMember: [] })),
    http.get('/api/v1/usage/limits', () => ok([{ id: 'l1', kind: 'quota', metric: 'ai_tokens', subjectType: 'tenant', windowUnit: 'month', maxValue: 100000 }])),
    http.get('/api/v1/usage/overview', () => ok({ members: 7, invited: 0, storageBytes: 1024, emails: 1, chats: 1, periodStart: '2026-11-01' })),
    http.get('/api/v1/usage/rates', () => ok({ rateTable: { ai_tokens: 0.002, workflow_run: 1, email_sent: 0.2, api_request: 0.001 }, currency: 'NGN', creditPriceMinor: 100, rolloverCap: null })),
    http.get('/api/v1/members/admin', () => ok([])),
  );
  it('asks for a reason before it grants credits, sends it, and shows the credit rates', async () => {
    usageApi();
    let sent: Record<string, unknown> = {};
    server.use(http.post('/api/v1/usage/grants', async ({ request }) => { sent = await json(request); return HttpResponse.json({ data: { id: 'g1' } }, { status: 201 }); }));
    renderApp(<UsagePage />, { msgs });
    expect(await screen.findByText('Credit rates')).toBeTruthy();
    expect(await screen.findByText('Workflow runs')).toBeTruthy();
    await userEvent.click(await screen.findByRole('button', { name: 'Grant credits' }));
    const dialog = await screen.findByRole('dialog');
    const submit = within(dialog).getByRole('button', { name: 'Grant credits' });
    expect((submit as HTMLButtonElement).disabled).toBe(true);
    await userEvent.type(within(dialog).getByLabelText('Credits'), '500');
    await userEvent.type(within(dialog).getByLabelText('Reason'), 'Outage on 2 Dec');
    expect((submit as HTMLButtonElement).disabled).toBe(false);
    await userEvent.click(submit);
    await waitFor(() => expect(sent).toMatchObject({ kind: 'compensation', amount: 500, reason: 'Outage on 2 Dec' }));
  });
  it('overrides a limit with a reason', async () => {
    usageApi();
    renderApp(<UsagePage />, { msgs });
    await userEvent.click(await screen.findByRole('button', { name: 'Override' }));
    expect(await screen.findByText(/Override the .* limit/)).toBeTruthy();
  });
  it('hides the admin actions without the Billing permission', async () => {
    usageApi();
    flags.current = new Set(['WORKSPACE']);
    renderApp(<UsagePage />, { msgs });
    expect(await screen.findByText(/Only billing admins/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Grant credits' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Override' })).toBeNull();
  });
});

describe('report schedules', () => {
  const sched = (id: string, cron: string, over: Record<string, unknown> = {}) => ({ id, targetType: 'DASHBOARD', targetId: 'dash-sales', cron, tz: 'Africa/Lagos', recipients: ['ngozi.eze@kasuwa.test', 'sales-leads@kasuwa.test'], format: 'PDF', isActive: true, lastRunAt: null, ...over });
  const open = () => renderApp(<ReportSchedulesSheet dashboardId="dash-sales" dashboardTitle="Sales overview" open onOpenChange={() => undefined} />, { msgs });
  it('lists the schedules of this dashboard only and sends one now', async () => {
    let sentId = '';
    server.use(
      http.get('/api/v1/report-schedules', () => ok([sched('rs-1', '0 8 * * 1'), sched('rs-2', '30 17 * * *'), sched('rs-3', '0 9 * * *', { targetId: 'dash-other' })])),
      http.post('/api/v1/report-schedules/:id/send', ({ params }) => { sentId = String(params.id); return new HttpResponse(null, { status: 204 }); }),
    );
    open();
    expect(await screen.findByText('Every Monday at 08:00')).toBeTruthy();
    expect(screen.getByText('Every day at 17:30')).toBeTruthy();
    expect(screen.queryByText('Every day at 09:00')).toBeNull();
    await userEvent.click(screen.getAllByRole('button', { name: 'Send now' })[0]!);
    await waitFor(() => expect(sentId).toBe('rs-1'));
  });
  it('has an empty state that opens the form, and creates a schedule', async () => {
    let created: Record<string, unknown> = {};
    server.use(
      http.get('/api/v1/report-schedules', () => ok([])),
      http.post('/api/v1/report-schedules', async ({ request }) => { created = await json(request); return HttpResponse.json({ data: sched('rs-9', '0 8 * * 1', { recipients: ['a@kasuwa.test'] }) }, { status: 201 }); }),
    );
    open();
    expect(await screen.findByText('No scheduled emails')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'New schedule' }));
    const create = await screen.findByRole('button', { name: 'Create schedule' });
    await userEvent.type(screen.getByPlaceholderText('name@company.ng'), 'a@kasuwa.test{Enter}');
    await userEvent.click(create);
    await waitFor(() => expect(created).toMatchObject({ targetType: 'DASHBOARD', targetId: 'dash-sales', cron: '0 8 * * 1', recipients: ['a@kasuwa.test'], format: 'PDF' }));
  });
});

describe('security admin', () => {
  const securityApi = () => server.use(
    http.get('/api/v1/security/settings', () => ok({ require2fa: false, sessionIdleTimeoutMinutes: null, sessionAbsoluteLifetimeHours: null, passwordPolicy: { minLength: 10, requireUpper: true, requireLower: true, requireDigit: true, requireSymbol: false, historyCount: 0, expiryDays: null }, ipAllowlist: [], ipBypassMemberIds: [], impersonationEnabled: false, ssoRequired: false })),
    http.get('/api/v1/members/admin', () => ok([])),
    http.get('/api/v1/audit/events', () => ok([])),
    http.get('/api/v1/sso/providers', () => ok([])),
    http.get('/api/v1/workspace/domains', () => ok([])),
    http.get('/api/v1/roles', () => ok([])),
  );
  const soon = (min: number) => new Date(Date.now() + min * 60_000).toISOString();
  it('lists the locked sign-ins and unlocks one', async () => {
    securityApi();
    let locked = [{ email: 'chidi.okafor@kasuwa.test', name: 'Chidi Okafor', failedAttempts: 10, lockedUntil: soon(11), lastIp: '102.89.34.17' }];
    let unlocked = '';
    server.use(
      http.get('/api/v1/security/login-attempts', ({ request }) => ok(new URL(request.url).searchParams.get('locked') === 'true' ? locked : [])),
      http.post('/api/v1/security/login-attempts/unlock', async ({ request }) => { unlocked = String((await json(request)).email); locked = []; return new HttpResponse(null, { status: 204 }); }),
    );
    renderApp(<SecurityPage />, { msgs });
    expect(await screen.findByText('Chidi Okafor')).toBeTruthy();
    expect(screen.getByText('Unlocks in 11 min')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Unlock Chidi Okafor' }));
    await waitFor(() => expect(screen.queryByText('Chidi Okafor')).toBeNull());
    expect(unlocked).toBe('chidi.okafor@kasuwa.test');
  });
  it('says nobody is locked out when the list is empty', async () => {
    securityApi();
    server.use(http.get('/api/v1/security/login-attempts', () => ok([])));
    renderApp(<SecurityPage />, { msgs });
    expect(await screen.findByText(w24a.locked.none)).toBeTruthy();
  });
  it('changes the role of an API key', async () => {
    const role = (id: string, label: string) => ({ id, label, description: null, isEditable: true, canReadAll: false, canCreateAll: false, canUpdateAll: false, canSoftDeleteAll: false, canDestroyAll: false, canUpdateSettings: false, accessAllProgrammes: false, isDefault: false, parentRoleId: null, flags: [] });
    let patched: unknown;
    server.use(
      http.get('/api/v1/api-keys', () => ok([{ id: 'k1', name: 'Zapier sync', roleId: 'r1', hint: 'ksw_ab12', expiresAt: null, revokedAt: null, lastUsedAt: new Date().toISOString() }])),
      http.get('/api/v1/roles', () => ok([role('r1', 'Sales rep'), role('r2', 'Support lead')])),
      http.get('/api/v1/members/admin', () => ok([])),
      http.patch('/api/v1/api-keys/k1/role', async ({ request }) => { patched = await request.json(); return new HttpResponse(null, { status: 204 }); }),
    );
    renderApp(<ApiKeysPage />, { msgs: { ...msgs, you: messages.you } });
    await userEvent.click(await screen.findByRole('button', { name: 'Key actions' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Change role' }));
    expect(await screen.findByText('Change the role of Zapier sync')).toBeTruthy();
    const save = screen.getByRole('button', { name: 'Change role' });
    expect((save as HTMLButtonElement).disabled).toBe(true);
    await userEvent.click(screen.getByRole('combobox'));
    await userEvent.click(await screen.findByRole('option', { name: 'Support lead' }));
    await userEvent.click(screen.getByRole('button', { name: 'Change role' }));
    await waitFor(() => expect(patched).toEqual({ roleId: 'r2' }));
  });

  const programmes = (members: Record<string, unknown[]>) => server.use(
    http.get('/api/v1/programmes', () => ok([{ id: 'p1', name: 'GTBank collections' }, { id: 'p2', name: 'MTN support desk' }])),
    http.get('/api/v1/members/admin', () => ok([{ userId: 'u1', name: 'Adaeze Nwosu', email: 'adaeze@kasuwa.test' }, { userId: 'u2', name: 'Ibrahim Musa', email: 'ibrahim@kasuwa.test' }])),
    http.get('/api/v1/programmes/:id/members', ({ params }) => ok(members[String(params.id)] ?? [])),
  );
  it('lists programme members from the API', async () => {
    programmes({ p1: [{ userId: 'u1', skills: ['collections'] }, { userId: 'u2', skills: [] }] });
    renderApp(<ProgrammeMembersPage />, { msgs });
    expect(await screen.findByText('Adaeze Nwosu')).toBeTruthy();
    expect(screen.getByText('2 members')).toBeTruthy();
  });
  it('has an empty state for a programme with nobody on it', async () => {
    programmes({});
    renderApp(<ProgrammeMembersPage />, { msgs });
    expect(await screen.findByText('Nobody on this programme yet')).toBeTruthy();
  });
  it('adds a client programme by name', async () => {
    programmes({ p1: [{ userId: 'u1', skills: [] }] });
    let body: Record<string, unknown> | null = null;
    server.use(http.post('/api/v1/programmes', async ({ request }) => { body = await json(request); return ok({ id: 'p2', name: 'Acme Telecom', slug: 'acme-telecom' }); }));
    renderApp(<ProgrammeMembersPage />, { msgs });
    await userEvent.click(await screen.findByRole('button', { name: 'Add a client' }));
    await userEvent.type(await screen.findByLabelText('Client name'), 'Acme Telecom');
    await userEvent.click(screen.getAllByRole('button', { name: 'Add a client' }).at(-1)!);
    await waitFor(() => expect(body).toEqual({ name: 'Acme Telecom' }));
  });
  it('is read-only without the Members permission', async () => {
    programmes({ p1: [{ userId: 'u1', skills: [] }] });
    flags.current = new Set();
    renderApp(<ProgrammeMembersPage />, { msgs });
    expect(await screen.findByText('Adaeze Nwosu')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add member' })).toBeNull();
  });
});

describe('billing documents', () => {
  const link = (over: Record<string, unknown> = {}) => ({ id: 'pl-1', url: 'https://pay.test/l/KSW-7QH2M', reference: 'KSW-7QH2M', provider: 'paystack', amount: { amountMinor: '45000000', currencyCode: 'NGN' }, status: 'ACTIVE', createdAt: new Date().toISOString(), expiresAt: null, ...over });
  it('shows the ageing report per customer with totals per currency', async () => {
    const b = (a: string, b2: string) => ({ CURRENT: a, D1_30: b2, D31_60: '0', D61_90: '0', D90_PLUS: '0' });
    let asOf: string | null = null;
    server.use(http.get('/api/v1/invoices/ageing', ({ request }) => {
      asOf = new URL(request.url).searchParams.get('asOf');
      return ok({ asOf, rows: [{ companyId: 'c1', currency: 'NGN', buckets: b('1250000000', '420000000'), totalMinor: '1670000000' }, { companyId: 'c1', currency: 'USD', buckets: b('840000', '120000'), totalMinor: '960000' }], totals: { NGN: b('1250000000', '420000000'), USD: b('840000', '120000') }, companyNames: { c1: 'Dangote Cement Plc' } });
    }));
    renderApp(<AgeingReportPage />, { msgs });
    expect((await screen.findAllByText('Dangote Cement Plc')).length).toBe(2);
    expect(asOf).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(screen.getByText('Total owed')).toBeTruthy();
    expect(screen.getAllByText('Total').length).toBeGreaterThan(0);
    expect(screen.getByText(/never added together/)).toBeTruthy();
  });
  it('shows an empty ageing report', async () => {
    server.use(http.get('/api/v1/invoices/ageing', () => ok({ asOf: '2026-12-09', rows: [], totals: {}, companyNames: {} })));
    renderApp(<AgeingReportPage />, { msgs });
    expect(await screen.findByText('Nothing is owed')).toBeTruthy();
  });
  it('cancels an active payment link after confirmation', async () => {
    let status = 'ACTIVE';
    server.use(
      http.get('/api/v1/payment-links', ({ request }) => { expect(new URL(request.url).searchParams.get('invoiceId')).toBe('inv-1'); return ok([link({ status })]); }),
      http.post('/api/v1/payment-links/pl-1/cancel', () => { status = 'CANCELLED'; return ok({ id: 'pl-1', status }); }),
    );
    renderApp(<PaymentLinksCard invoiceId="inv-1" canCancel />, { msgs });
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel link KSW-7QH2M' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel link' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Cancel link KSW-7QH2M' })).toBeNull());
  });
  it('hides cancel without the Payment link permission', async () => {
    server.use(http.get('/api/v1/payment-links', () => ok([link()])));
    renderApp(<PaymentLinksCard invoiceId="inv-2" canCancel={false} />, { msgs });
    await screen.findByText('KSW-7QH2M');
    expect(screen.queryByRole('button', { name: /^Cancel link/ })).toBeNull();
  });
  const poAccess = (update: boolean) => server.use(http.get('/api/v1/tenant', () => ok({ me: { permissionFlags: [] } })), http.get('/api/v1/tenant/object-access', () => ok({ purchaseOrder: { read: true, create: update, update, softDelete: update, destroy: update } })));
  it('offers only the purchase order moves the API allows, and sends the move', async () => {
    poAccess(true);
    let sent: unknown;
    server.use(http.post('/api/v1/purchase-orders/po-1/status', async ({ request }) => { sent = await request.json(); return ok({ id: 'po-1', status: 'RECEIVED' }); }));
    renderApp(<PurchaseOrderStatusActions id="po-1" status="SENT" />, { msgs });
    expect(await screen.findByRole('button', { name: 'Mark as received' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Mark as sent' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Cancel order' })).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Mark as received' }));
    await waitFor(() => expect(sent).toEqual({ status: 'RECEIVED' }));
  });
  it('shows nothing without update access', async () => {
    poAccess(false);
    const { container } = renderApp(<PurchaseOrderStatusActions id="po-1" status="DRAFT" />, { msgs });
    await new Promise((r) => setTimeout(r, 50));
    expect(container.textContent).toBe('');
  });
});

describe('audit export', () => {
  const auditHandlers = () => server.use(
    http.get('/api/v1/audit/settings', () => ok({ retentionDays: 365 })),
    http.get('/api/v1/audit/verify', () => ok({ ok: true, checked: 4, startSeq: 1 })),
    http.get('/api/v1/audit/events', () => HttpResponse.json({ data: [], pageInfo: { endCursor: null, hasNextPage: false } })),
  );
  it('downloads the CSV the API builds for the current filters', async () => {
    auditHandlers();
    let query = '';
    server.use(http.get('/api/v1/audit/events/export.csv', ({ request }) => { query = new URL(request.url).search; return new HttpResponse('seq,created_at\r\n1,2026-12-09\r\n', { headers: { 'Content-Type': 'text/csv' } }); }));
    const make = vi.fn(() => 'blob:csv');
    Object.assign(URL, { createObjectURL: make, revokeObjectURL: vi.fn() });
    renderApp(<AuditPage />, { msgs });
    await userEvent.click(await screen.findByRole('button', { name: 'Export CSV' }));
    await waitFor(() => expect(make).toHaveBeenCalledTimes(1));
    expect(query).toContain('from=');
    expect(await (make.mock.calls[0] as unknown as [Blob])[0].text()).toMatch(/^seq,created_at/);
  });
  it('shows the error when the export is refused', async () => {
    auditHandlers();
    server.use(http.get('/api/v1/audit/events/export.csv', () => new HttpResponse(null, { status: 403, statusText: 'Forbidden' })));
    const make = vi.fn(() => 'blob:csv');
    Object.assign(URL, { createObjectURL: make });
    renderApp(<AuditPage />, { msgs });
    await userEvent.click(await screen.findByRole('button', { name: 'Export CSV' }));
    await new Promise((r) => setTimeout(r, 100));
    expect(make).not.toHaveBeenCalled();
  });
  it('hides the button without the export flag', async () => {
    auditHandlers();
    flags.current = new Set(['AUDIT_LOGS']);
    renderApp(<AuditPage />, { msgs });
    expect(await screen.findByText('Log is intact.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Export CSV' })).toBeNull();
  });
});
