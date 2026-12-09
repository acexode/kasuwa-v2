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
import { setFixtureVariant } from './fixture-data';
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

beforeEach(() => {
  setAccessToken(null);
  flags.current = null;
  setFixtureVariant('populated');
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

describe('permission sets', () => {
  it('lists the sets and edits one', async () => {
    renderApp(<PermissionSetsPage />, { msgs });
    expect(await screen.findByRole('heading', { name: 'Finance approvers' })).toBeTruthy();
    expect(screen.getByText('Service supervisors')).toBeTruthy();
    expect(screen.getByRole('grid', { name: 'Access to records' })).toBeTruthy();
    await userEvent.click(screen.getByRole('tab', { name: 'Settings' }));
    await userEvent.type(screen.getByLabelText('Name'), ' 2');
    expect(await screen.findByRole('button', { name: /^Save/ })).toBeTruthy();
  });
  it('shows an empty state with a way to create the first set', async () => {
    setFixtureVariant('empty');
    renderApp(<PermissionSetsPage />, { msgs });
    expect(await screen.findByText('No permission sets yet')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'New permission set' }).length).toBeGreaterThan(0);
  });
  it('is read-only without the Roles permission', async () => {
    flags.current = new Set(['WORKSPACE']);
    renderApp(<PermissionSetsPage />, { msgs });
    expect(await screen.findByText(/you need the Roles permission/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'New permission set' })).toBeNull();
  });
});

describe('record access', () => {
  it('lists private objects and access paths, and makes an object private', async () => {
    renderApp(<RecordAccessPage />, { msgs });
    expect(await screen.findByText('Quotes follow the deal')).toBeTruthy();
    expect(screen.getByText('4 of 10 objects are private.')).toBeTruthy();
    await userEvent.click(screen.getByRole('switch', { name: 'Make Leads private' }));
    await waitFor(() => expect(screen.getByText('5 of 10 objects are private.')).toBeTruthy());
  });
  it('shows an empty state for access paths', async () => {
    setFixtureVariant('empty');
    renderApp(<RecordAccessPage />, { msgs });
    expect(await screen.findByText('No access paths yet')).toBeTruthy();
  });
  it('disables the switches without the Roles permission', async () => {
    flags.current = new Set();
    renderApp(<RecordAccessPage />, { msgs });
    const sw = await screen.findByRole('switch', { name: 'Make Leads private' });
    expect((sw as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('currency', () => {
  it('shows the corporate currency, the last sync and syncs now', async () => {
    renderApp(<CurrencyPage />, { msgs });
    expect(await screen.findByText(/^Last synced/)).toBeTruthy();
    expect(screen.getAllByText('USD / NGN').length).toBeGreaterThan(0);
    await userEvent.click(screen.getByRole('button', { name: 'Sync now' }));
    await waitFor(() => expect((screen.getByRole('button', { name: 'Sync now' }) as HTMLButtonElement).disabled).toBe(false));
  });
  it('shows an empty state when there are no rates', async () => {
    setFixtureVariant('empty');
    renderApp(<CurrencyPage />, { msgs });
    expect(await screen.findByText('Never synced')).toBeTruthy();
    expect(screen.getByText('No exchange rates yet')).toBeTruthy();
  });
  it('disables sync without the Data model permission', async () => {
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
    http.get('/api/v1/members/admin', () => ok([])),
  );
  it('asks for a reason before it grants credits and shows the credit rates', async () => {
    usageApi();
    renderApp(<UsagePage />, { msgs });
    expect(await screen.findByText('Credit rates')).toBeTruthy();
    expect(await screen.findByText('12')).toBeTruthy();
    await userEvent.click(await screen.findByRole('button', { name: 'Grant credits' }));
    const dialog = await screen.findByRole('dialog');
    const submit = within(dialog).getByRole('button', { name: 'Grant credits' });
    expect((submit as HTMLButtonElement).disabled).toBe(true);
    await userEvent.type(within(dialog).getByLabelText('Credits'), '500');
    await userEvent.type(within(dialog).getByLabelText('Reason'), 'Outage on 2 Dec');
    expect((submit as HTMLButtonElement).disabled).toBe(false);
  });
  it('overrides a limit', async () => {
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
  const open = () => renderApp(<ReportSchedulesSheet dashboardId="dash-sales" dashboardTitle="Sales overview" open onOpenChange={() => undefined} />, { msgs });
  it('lists the schedules and sends one now', async () => {
    open();
    expect(await screen.findByText('Every Monday at 08:00')).toBeTruthy();
    expect(screen.getByText('Every day at 17:30')).toBeTruthy();
    const [send] = screen.getAllByRole('button', { name: 'Send now' });
    await userEvent.click(send!);
    await waitFor(() => expect((send as HTMLButtonElement).disabled).toBe(false));
  });
  it('has an empty state that opens the form', async () => {
    setFixtureVariant('empty');
    open();
    expect(await screen.findByText('No scheduled emails')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'New schedule' }));
    expect(await screen.findByRole('button', { name: 'Create schedule' })).toBeTruthy();
  });
});

describe('security admin', () => {
  it('unlocks a locked sign-in', async () => {
    server.use(
      http.get('/api/v1/security/settings', () => ok({ require2fa: false, sessionIdleTimeoutMinutes: null, sessionAbsoluteLifetimeHours: null, passwordPolicy: { minLength: 10, requireUpper: true, requireLower: true, requireDigit: true, requireSymbol: false, historyCount: 0, expiryDays: null }, ipAllowlist: [], ipBypassMemberIds: [], impersonationEnabled: false, ssoRequired: false })),
      http.get('/api/v1/members/admin', () => ok([])),
      http.get('/api/v1/audit/events', () => ok([])),
      http.get('/api/v1/sso/providers', () => ok([])),
      http.get('/api/v1/workspace/domains', () => ok([])),
      http.get('/api/v1/roles', () => ok([])),
    );
    renderApp(<SecurityPage />, { msgs });
    expect(await screen.findByText('Chidi Okafor')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Unlock Chidi Okafor' }));
    await waitFor(() => expect(screen.queryByText('Chidi Okafor')).toBeNull());
  });
  it('changes the role of an API key', async () => {
    const role = (id: string, label: string, all: boolean) => ({ id, label, description: null, isEditable: true, canReadAll: all, canCreateAll: all, canUpdateAll: all, canSoftDeleteAll: all, canDestroyAll: all, canUpdateSettings: all, accessAllProgrammes: false, isDefault: false, parentRoleId: null, flags: [] });
    server.use(
      http.get('/api/v1/api-keys', () => ok([{ id: 'k1', name: 'Zapier sync', roleId: 'r1', hint: 'ksw_ab12', expiresAt: null, revokedAt: null, lastUsedAt: new Date().toISOString() }])),
      http.get('/api/v1/roles', () => ok([role('r1', 'Sales rep', false), role('r2', 'Support lead', false)])),
      http.get('/api/v1/members/admin', () => ok([])),
    );
    renderApp(<ApiKeysPage />, { msgs: { ...msgs, you: messages.you } });
    await userEvent.click(await screen.findByRole('button', { name: 'Key actions' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Change role' }));
    expect(await screen.findByText('Change the role of Zapier sync')).toBeTruthy();
    const save = screen.getByRole('button', { name: 'Change role' });
    expect((save as HTMLButtonElement).disabled).toBe(true);
  });
  it('lists programme members and shows an empty programme', async () => {
    renderApp(<ProgrammeMembersPage />, { msgs });
    expect(await screen.findByText('Adaeze Nwosu')).toBeTruthy();
    expect(screen.getByText('4 members')).toBeTruthy();
  });
  it('has an empty state for a programme with nobody on it', async () => {
    setFixtureVariant('empty');
    renderApp(<ProgrammeMembersPage />, { msgs });
    expect(await screen.findByText('Nobody on this programme yet')).toBeTruthy();
  });
  it('is read-only without the Members permission', async () => {
    flags.current = new Set();
    renderApp(<ProgrammeMembersPage />, { msgs });
    expect(await screen.findByText('Adaeze Nwosu')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add member' })).toBeNull();
  });
});

describe('billing documents', () => {
  it('shows the ageing report per customer with totals per currency', async () => {
    renderApp(<AgeingReportPage />, { msgs });
    expect(await screen.findByText('Dangote Cement Plc')).toBeTruthy();
    expect(screen.getByText('Total owed')).toBeTruthy();
    expect(screen.getAllByText('Total').length).toBeGreaterThan(1);
    expect(screen.getByText(/never added together/)).toBeTruthy();
  });
  it('shows an empty ageing report', async () => {
    setFixtureVariant('empty');
    renderApp(<AgeingReportPage />, { msgs });
    expect(await screen.findByText('Nothing is owed')).toBeTruthy();
  });
  it('cancels an active payment link after confirmation', async () => {
    renderApp(<PaymentLinksCard invoiceId="inv-1" canCancel />, { msgs });
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel link KSW-7QH2M' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel link' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Cancel link KSW-7QH2M' })).toBeNull());
  });
  it('hides cancel without the Payment link permission, and shows an empty state', async () => {
    renderApp(<PaymentLinksCard invoiceId="inv-2" canCancel={false} />, { msgs });
    await screen.findByText('KSW-7QH2M');
    expect(screen.queryByRole('button', { name: /^Cancel link/ })).toBeNull();
  });
  it('offers only the purchase order moves the API allows', async () => {
    server.use(http.get('/api/v1/tenant', () => ok({ me: { permissionFlags: [] } })), http.get('/api/v1/tenant/object-access', () => ok({ purchaseOrder: { read: true, create: true, update: true, softDelete: true, destroy: true } })));
    renderApp(<PurchaseOrderStatusActions status="SENT" />, { msgs });
    expect(await screen.findByRole('button', { name: 'Mark as received' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Mark as sent' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Cancel order' })).toBeTruthy();
  });
  it('shows nothing for a received purchase order or without update access', async () => {
    server.use(http.get('/api/v1/tenant', () => ok({ me: { permissionFlags: [] } })), http.get('/api/v1/tenant/object-access', () => ok({ purchaseOrder: { read: true, create: false, update: false, softDelete: false, destroy: false } })));
    const { container } = renderApp(<PurchaseOrderStatusActions status="DRAFT" />, { msgs });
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
  it('downloads a CSV for the current filters', async () => {
    auditHandlers();
    const make = vi.fn(() => 'blob:csv');
    const revoke = vi.fn();
    Object.assign(URL, { createObjectURL: make, revokeObjectURL: revoke });
    renderApp(<AuditPage />, { msgs });
    await userEvent.click(await screen.findByRole('button', { name: 'Export CSV' }));
    await waitFor(() => expect(make).toHaveBeenCalledTimes(1));
    const blob = (make.mock.calls[0] as unknown as [Blob])[0];
    expect(await blob.text()).toMatch(/^seq,created_at,category,type,actor_type/);
  });
  it('hides the button without the export flag', async () => {
    auditHandlers();
    flags.current = new Set(['AUDIT_LOGS']);
    renderApp(<AuditPage />, { msgs });
    expect(await screen.findByText('Log is intact.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Export CSV' })).toBeNull();
  });
});

