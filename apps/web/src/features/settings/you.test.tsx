import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { setAccessToken } from '@/lib/api';
import { server } from '@/test/msw';
import { messages, renderApp } from '@/test/render';
import accounts from '../../../messages/en/accounts.json';
import appPreferences from '../../../messages/en/appPreferences.json';
import experience from '../../../messages/en/experience.json';
import forecasting from '../../../messages/en/forecasting.json';
import payments from '../../../messages/en/payments.json';
import profileMsgs from '../../../messages/en/profile.json';
import recordPage from '../../../messages/en/recordPage.json';
import settingsNav from '../../../messages/en/settingsNav.json';
import wsettings from '../../../messages/en/wsettings.json';
import you from '../../../messages/en/you.json';
import fr from '../../../messages/fr/you.json';
import pcm from '../../../messages/pcm/you.json';
import { AccountsPage } from '../settings-accounts/accounts-page';
import { ExperiencePage } from './experience/experience-page';
import { SettingsHome } from './home/settings-home';
import { SettingsShell } from './nav/settings-shell';
import { setSettingsAttention } from './nav/registry';
import './nav/pages';
import '../forecasting/register';
import '../payments/register';
import './workspace-pages';
import { NotificationsSettingsPage } from './preferences/notifications-settings-page';
import { AppPreferencesPage, PREF_DEFAULTS } from './preferences/app-preferences-page';
import { joinPhone, ProfilePage, splitPhone } from './profile/profile-page';
import { ApiKeysPage, isFullAdmin, staleAdminKey } from './security/api-keys-page';
import { describeAgent, ProfileSecurityPage, protectionScore } from './security/profile-security-page';

let pathname = '/acme/settings/profile';
vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => pathname, useParams: () => ({ tenant: 'acme' }) };
});

const msgs = { ...messages, accounts, appPreferences, experience, forecasting, payments, profile: profileMsgs, recordPage, settingsNav, wsettings, you };
const PROFILE = {
  id: 'u1', email: 'ada@acme.test', emailVerifiedAt: '2026-01-01T00:00:00Z', name: 'Ada Lovelace', givenNames: ['Ada'], familyName: 'Lovelace', avatarUrl: null,
  locale: 'en', timeZone: 'Africa/Lagos', phone: '+2348030000000', preferences: {}, passwordChangedAt: '2026-08-28T00:00:00Z', permissionFlags: ['WORKSPACE', 'SECURITY'],
};

const base = (profile: Record<string, unknown> = {}) => [
  http.post('/api/v1/auth/refresh', () => HttpResponse.json({ accessToken: 'jwt' })),
  http.get('/api/v1/auth/me', () => HttpResponse.json({ data: { user: { id: 'u1', email: 'ada@acme.test', name: 'Ada Lovelace' }, memberships: [{ memberId: 'm1', status: 'active', tenant: { id: 't1', slug: 'acme', name: 'Acme' } }] } })),
  http.get('/api/v1/me/profile', () => HttpResponse.json({ data: { ...PROFILE, ...profile } })),
  http.get('/api/v1/me/email-change', () => HttpResponse.json({ data: null })),
  http.get('/api/v1/me/security/2fa', () => HttpResponse.json({ data: { totpEnabled: false, backupCodesRemaining: 0, passkeys: 0, smsPhone: null } })),
];

beforeEach(() => { setAccessToken(null); pathname = '/acme/settings/profile'; });

describe('translations', () => {
  // Every locale carries every key the English You pages use.
  const keys = (o: unknown, p = ''): string[] => (o && typeof o === 'object' ? Object.entries(o).flatMap(([k, v]) => keys(v, `${p}${k}.`)) : [p]);
  it('has the same keys in en, fr and pcm', () => {
    expect(keys(fr).sort()).toEqual(keys(you).sort());
    expect(keys(pcm).sort()).toEqual(keys(you).sort());
  });
});

describe('profile page', () => {
  it('splits the phone number into the +234 chip and the national part, and joins it back', () => {
    expect(splitPhone('+2348030000000')).toEqual({ dial: '+234', rest: '8030000000' });
    expect(splitPhone('+447700900123')).toEqual({ dial: '', rest: '+447700900123' });
    expect(joinPhone('+234', '0803 000 0000')).toBe('+2348030000000');
    expect(joinPhone('', '+447700900123')).toBe('+447700900123');
    expect(joinPhone('+234', '')).toBe('');
  });

  it('shows the teammate card and sends only the changed work fields', async () => {
    let body: unknown;
    server.use(...base(), http.patch('/api/v1/me/profile', async ({ request }) => { body = await request.json(); return HttpResponse.json({ data: PROFILE }); }));
    renderApp(<ProfilePage />, { msgs });
    const title = await screen.findByLabelText('Job title');
    expect(await screen.findByText('How teammates see you')).toBeInTheDocument();
    await userEvent.type(title, 'Head of operations');
    // The teammate card follows the draft before it is saved.
    expect(screen.getAllByText('Head of operations').length).toBeGreaterThan(0);
    await userEvent.click(screen.getByRole('button', { name: /^Save/ }));
    await waitFor(() => expect(body).toEqual({ preferences: { profile: { jobTitle: 'Head of operations' } } }));
  });

  it('keeps the phone field, validates it and saves it as an international number', async () => {
    let body: unknown;
    server.use(...base({ phone: null }), http.patch('/api/v1/me/profile', async ({ request }) => { body = await request.json(); return HttpResponse.json({ data: PROFILE }); }));
    renderApp(<ProfilePage />, { msgs });
    const phone = await screen.findByLabelText('Mobile number');
    await userEvent.type(phone, '123');
    expect(await screen.findByText(/international format/)).toBeInTheDocument();
    await userEvent.clear(phone);
    await userEvent.type(phone, '+2348012345678');
    await userEvent.click(screen.getByRole('button', { name: /^Save/ }));
    await waitFor(() => expect(body).toEqual({ phone: '+2348012345678' }));
  });
});

describe('notifications page', () => {
  const prefHandlers = (prefs: unknown[] = []) => http.get('/api/v1/notifications/preferences', () => HttpResponse.json({ data: prefs }));

  it('asks for a number when the profile has none, and disables WhatsApp until there is one', async () => {
    server.use(...base({ phone: null }), prefHandlers());
    renderApp(<NotificationsSettingsPage />, { msgs });
    expect(await screen.findByText('WhatsApp is off for you.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Add number' })).toHaveAttribute('href', '/acme/settings/profile#phone');
    expect(screen.getByRole('checkbox', { name: 'Someone mentions me via WhatsApp' })).toBeDisabled();
  });

  it('drafts changes and saves one preference per changed cell, with the quiet hours', async () => {
    const puts: unknown[] = [];
    let patch: unknown;
    server.use(
      ...base(), prefHandlers(),
      http.put('/api/v1/notifications/preferences', async ({ request }) => { puts.push(await request.json()); return new HttpResponse(null, { status: 204 }); }),
      http.patch('/api/v1/me/profile', async ({ request }) => { patch = await request.json(); return HttpResponse.json({ data: PROFILE }); }),
    );
    renderApp(<NotificationsSettingsPage />, { msgs });
    const email = await screen.findByRole('checkbox', { name: 'Someone mentions me via Email' });
    expect(email).toHaveAttribute('aria-checked', 'false');
    await userEvent.click(email);
    expect(puts).toHaveLength(0); // nothing is sent until Save
    expect(screen.getByText('1 alert changed')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('switch', { name: /^Pause notifications/ }));
    await userEvent.click(screen.getByRole('button', { name: /^Save/ }));
    await waitFor(() => expect(puts).toEqual([{ type: 'mention', channel: 'email', enabled: true }]));
    await waitFor(() => expect(patch).toEqual({ preferences: { notifications: { quiet: { on: true } } } }));
  });

  it('lists a type another stream emits under Other alerts', async () => {
    server.use(...base(), prefHandlers([{ type: 'anomaly.spike', channel: 'email', enabled: true }]));
    renderApp(<NotificationsSettingsPage />, { msgs });
    expect(await screen.findByText('Other alerts')).toBeInTheDocument();
    expect(screen.getByText('anomaly.spike')).toBeInTheDocument();
  });
});

describe('security page', () => {
  it('describes user agents and scores the four protections', () => {
    expect(describeAgent('Mozilla/5.0 (Windows NT 10.0) AppleWebKit Chrome/120 Safari/537')).toEqual({ kind: 'browser', browser: 'Chrome', os: 'Windows' });
    expect(describeAgent('Mozilla/5.0 (Linux; Android 14) Chrome/120 Mobile Safari/537').kind).toBe('phone');
    expect(describeAgent('node-fetch/1.0').kind).toBe('script');
    expect(describeAgent(null).kind).toBe('script');
    expect(protectionScore({ totpEnabled: false, backupCodesRemaining: 0, passkeys: 0, smsPhone: null })).toBe(1);
    expect(protectionScore({ totpEnabled: true, backupCodesRemaining: 8, passkeys: 1, smsPhone: null })).toBe(4);
  });

  it('shows the 1/4 ring with two-factor off, lists sessions and activity, and changes the password in a dialog', async () => {
    let body: unknown;
    server.use(
      ...base(),
      http.get('/api/v1/me/security/passkeys', () => HttpResponse.json({ data: [] })),
      http.get('/api/v1/me/security/sessions', () => HttpResponse.json({ data: [
        { id: 's1', userAgent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/120 Safari/537', ip: '1.2.3.4', lastActiveAt: new Date().toISOString(), createdAt: new Date().toISOString(), current: true },
        { id: 's2', userAgent: 'curl/8', ip: '127.0.0.1', lastActiveAt: new Date(Date.now() - 3_600_000).toISOString(), createdAt: new Date().toISOString(), current: false },
      ] })),
      http.get('/api/v1/me/security/activity', () => HttpResponse.json({ data: [{ ip: '1.2.3.4', user_agent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/120 Safari/537', success: false, reason: 'bad_credentials', created_at: new Date().toISOString() }] })),
      http.post('/api/v1/me/password', async ({ request }) => { body = await request.json(); return HttpResponse.json({ data: { revoked: 1 } }, { status: 201 }); }),
    );
    renderApp(<ProfileSecurityPage />, { msgs });
    expect(await screen.findByText('Your account is protected by a password only')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: '1/4' })).toBeInTheDocument();
    expect(await screen.findByText('2 sessions on 2 devices.')).toBeInTheDocument();
    expect(screen.getByText('Script or API client', { selector: 'span.truncate' })).toBeInTheDocument();
    expect(await screen.findByText('Failed or blocked sign-in')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Change password' }));
    const dialog = await screen.findByRole('dialog');
    const submit = within(dialog).getByRole('button', { name: 'Change password' });
    await userEvent.type(within(dialog).getByLabelText('Current password'), 'old-password-1');
    await userEvent.type(within(dialog).getByLabelText('New password'), 'a-new-passphrase');
    await userEvent.type(within(dialog).getByLabelText('Confirm new password'), 'a-new-passphras');
    expect(within(dialog).getByText('The passwords do not match.')).toBeTruthy();
    expect(submit).toBeDisabled();
    await userEvent.type(within(dialog).getByLabelText('Confirm new password'), 'e');
    expect(submit).toBeEnabled();
    await userEvent.click(submit);
    await waitFor(() => expect(body).toEqual({ currentPassword: 'old-password-1', newPassword: 'a-new-passphrase', signOutOthers: true }));
  });
});

describe('api keys page', () => {
  const role = (over: Record<string, unknown> = {}) => ({ id: 'r1', label: 'Admin', description: null, isEditable: false, canReadAll: true, canCreateAll: true, canUpdateAll: true, canSoftDeleteAll: true, canDestroyAll: true, canUpdateSettings: true, accessAllProgrammes: true, isDefault: false, parentRoleId: null, flags: [], ...over });
  const key = (over: Record<string, unknown> = {}) => ({ id: 'k1', name: 'Old import script', roleId: 'r1', hint: 'ksw_ab12_...', expiresAt: null, revokedAt: null, lastUsedAt: null, createdAt: '2026-01-01T00:00:00Z', ...over });

  it('finds a full-admin key that has gone quiet', () => {
    expect(isFullAdmin(role())).toBe(true);
    expect(isFullAdmin(role({ canDestroyAll: false }))).toBe(false);
    const now = Date.parse('2026-11-29T00:00:00Z');
    expect(staleAdminKey([key({ lastUsedAt: '2026-08-01T00:00:00Z' })] as never, [role()] as never, now)?.id).toBe('k1');
    expect(staleAdminKey([key({ lastUsedAt: '2026-11-20T00:00:00Z' })] as never, [role()] as never, now)).toBeUndefined();
    expect(staleAdminKey([key({ createdAt: '2026-11-28T00:00:00Z' })] as never, [role()] as never, now)).toBeUndefined(); // brand new, never used
    expect(staleAdminKey([key({ createdAt: '2026-05-01T00:00:00Z' })] as never, [role()] as never, now)?.id).toBe('k1'); // never used for 7 months
    expect(staleAdminKey([key({ revokedAt: '2026-11-01T00:00:00Z' })] as never, [role()] as never, now)).toBeUndefined();
  });

  it('lists keys with what they can do, warns about the stale admin key and creates one from the drawer', async () => {
    let created: Record<string, unknown> | undefined;
    server.use(
      ...base(),
      http.get('/api/v1/api-keys', () => HttpResponse.json({ data: [key(), key({ id: 'k2', name: 'Zapier', roleId: 'r2', hint: 'ksw_cd34_...', lastUsedAt: new Date().toISOString(), expiresAt: '2027-06-30T00:00:00Z' })] })),
      http.get('/api/v1/roles', () => HttpResponse.json({ data: [role(), role({ id: 'r2', label: 'Sales rep', canDestroyAll: false, canUpdateSettings: false })] })),
      http.get('/api/v1/members/admin', () => HttpResponse.json({ data: [{ id: 'm1', userId: 'u1', email: 'ada@acme.test', name: 'Ada', status: 'active', roleIds: ['r2'], attributes: {} }] })),
      http.post('/api/v1/api-keys', async ({ request }) => { created = (await request.json()) as Record<string, unknown>; return HttpResponse.json({ data: { token: 'ksw_secret' } }, { status: 201 }); }),
    );
    renderApp(<ApiKeysPage />, { msgs });
    expect(await screen.findByText('Zapier')).toBeInTheDocument();
    expect(screen.getByText('Personal keys for scripts and tools like Zapier. 2 active.')).toBeInTheDocument();
    expect(screen.getAllByText('Full admin access').length).toBeGreaterThan(0);
    expect(screen.getByText(/“Old import script” has full admin access/)).toBeInTheDocument();
    expect(screen.getByText('Sales rep')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'New key' }));
    const drawer = await screen.findByRole('dialog');
    await userEvent.type(within(drawer).getByLabelText('Name'), 'Paystack relay');
    await userEvent.click(within(drawer).getByRole('tab', { name: 'Same as me' }));
    await userEvent.click(within(drawer).getByRole('tab', { name: '1 year' }));
    await userEvent.click(within(drawer).getByRole('button', { name: 'Create key' }));
    await waitFor(() => expect(created).toBeTruthy());
    expect(created).toMatchObject({ name: 'Paystack relay', roleId: 'r2' });
    expect(Date.parse(String(created!.expiresAt)) - Date.now()).toBeGreaterThan(360 * 86_400_000);
    expect(await screen.findByText('ksw_secret')).toBeInTheDocument();
  });
});

describe('connected accounts page', () => {
  it('shows an expired account as needing sign-in and logs only to the chosen rules', async () => {
    const patches: unknown[] = [];
    server.use(
      ...base(),
      http.get('/api/v1/connected-accounts', () => HttpResponse.json({ data: [
        { id: 'a1', provider: 'google', handle: 'ada@acme.test', scope: 'user', auth_failed_at: null },
        { id: 'a2', provider: 'microsoft', handle: 'ops@acme.test', scope: 'user', auth_failed_at: '2026-11-24T00:00:00Z' },
      ] })),
      http.get('/api/v1/message-channels', () => HttpResponse.json({ data: [
        { id: 'c1', connected_account_id: 'a1', handle: 'ada@acme.test', visibility: 'subject', contact_auto_creation: 'sent_and_received', exclude_non_professional: false, exclude_groups: false, exclude_bulk: false, folder_policy: 'all', writeback_enabled: false, is_sync_enabled: true, sync_stage: 'idle', sync_error: null, last_synced_at: new Date().toISOString() },
        { id: 'c2', connected_account_id: 'a2', handle: 'ops@acme.test', visibility: 'subject', contact_auto_creation: 'sent_and_received', exclude_non_professional: false, exclude_groups: false, exclude_bulk: false, folder_policy: 'all', writeback_enabled: false, is_sync_enabled: true, sync_stage: 'failed', sync_error: null, last_synced_at: null },
      ] })),
      http.get('/api/v1/calendar/channels', () => HttpResponse.json({ data: [{ id: 'cal1', handle: 'ada@acme.test', is_sync_enabled: true, last_synced_at: null }] })),
      http.get('/api/v1/email-blocklist', () => HttpResponse.json({ data: [{ id: 'b1', kind: 'domain', value: 'gtbank.com' }] })),
      http.patch('/api/v1/message-channels/:id', async ({ request, params }) => { patches.push([params.id, await request.json()]); return HttpResponse.json({ data: {} }); }),
    );
    renderApp(<AccountsPage />, { msgs });
    expect(await screen.findByText('Google Workspace')).toBeInTheDocument();
    expect(screen.getByText('Syncing')).toBeInTheDocument();
    expect(screen.getByText('Needs sign-in')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reconnect' })).toBeInTheDocument();
    expect(screen.getByText('gtbank.com')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Calendar sync' })).toBeChecked();
    await userEvent.click(screen.getByRole('switch', { name: 'Skip newsletters and bulk mail' }));
    await waitFor(() => expect(patches).toHaveLength(2)); // applied to every channel
    expect(patches).toContainEqual(['c1', { excludeBulk: true }]);
  });
});

describe('experience and app preferences', () => {
  it('saves the accessibility switches with the rest of the draft', async () => {
    let body: unknown;
    server.use(...base(), http.patch('/api/v1/me/profile', async ({ request }) => { body = await request.json(); return HttpResponse.json({ data: PROFILE }); }));
    renderApp(<ExperiencePage />, { msgs });
    await userEvent.click(await screen.findByRole('switch', { name: 'Larger text' }));
    await userEvent.click(screen.getByRole('button', { name: /^Save/ }));
    await waitFor(() => expect(body).toEqual({ preferences: { largerText: true } }));
  });

  it('resets every app preference to its default', async () => {
    let body: { preferences?: Record<string, unknown> } = {};
    server.use(...base(), http.patch('/api/v1/me/profile', async ({ request }) => { body = (await request.json()) as typeof body; return HttpResponse.json({ data: PROFILE }); }));
    renderApp(<AppPreferencesPage />, { msgs });
    await userEvent.click(await screen.findByRole('button', { name: 'Reset to defaults' }));
    await waitFor(() => expect(body.preferences).toMatchObject({ openRecordsIn: 'panel', rowsPerPage: 50, confirmLeave: true }));
    expect(Object.keys(body.preferences ?? {}).sort()).toEqual(Object.keys(PREF_DEFAULTS).sort());
  });
});

describe('settings home and shell', () => {
  it('lists what needs attention and every group, and the sidebar dot follows the attention store', async () => {
    pathname = '/acme/settings';
    server.use(
      ...base({ emailVerifiedAt: null, phone: null, permissionFlags: ['WORKSPACE', 'DATA_MODEL', 'LAYOUTS', 'MARKETING_MANAGE', 'REVENUE_ADMIN', 'COMMERCE_ADMIN'] }),
      http.get('/api/v1/notifications/preferences', () => HttpResponse.json({ data: [] })),
      http.get('/api/v1/workspace', () => HttpResponse.json({ data: { name: 'Acme', slug: 'acme', defaultCurrency: 'NGN', defaultTimeZone: 'Africa/Lagos' } })),
      http.get('/api/v1/audit/events', () => HttpResponse.json({ data: [{ id: 'e1', type: 'role.updated', createdAt: '2026-11-28T10:00:00Z', actor: { type: 'user', id: 'u1', name: 'Ada Lovelace' } }], pageInfo: { endCursor: null, hasNextPage: false } })),
    );
    renderApp(<SettingsShell tenant="acme"><SettingsHome /></SettingsShell>, { msgs });
    expect(await screen.findByText('Turn on two-factor sign-in')).toBeInTheDocument();
    expect(await screen.findByText('Verify your email address')).toBeInTheDocument();
    expect(await screen.findByText('Add a phone number for WhatsApp alerts')).toBeInTheDocument();
    expect(await screen.findByText('updated role', { exact: false })).toBeInTheDocument();
    const nav = screen.getAllByRole('navigation', { name: 'Settings' }).find((n) => n.querySelector('[data-group]'))!;
    expect(nav.querySelectorAll('[data-group]').length).toBeGreaterThanOrEqual(7);
    // Pages registered outside nav/pages.ts stay in the sidebar and in the counts.
    const group = (id: string) => nav.querySelector(`[data-group="${id}"]`)!;
    const pages = (id: string) => [...group(id).querySelectorAll('a')].map((a) => a.textContent);
    expect(pages('data')).toEqual(expect.arrayContaining(['Translations', 'Forecasting']));
    expect(pages('layouts')).toContain('Page layouts');
    expect(pages('channels')).toContain('Communication overview');
    expect(pages('compliance')).toContain('Legal and DPA');
    expect(pages('workspace')).toContain('Lab');
    await waitFor(() => expect(within(nav).getAllByText('Profile').length).toBeGreaterThan(0));
    act(() => setSettingsAttention('experience', true));
    const experience = [...group('you').querySelectorAll('a')].find((a) => a.textContent === 'Experience')!;
    await waitFor(() => expect(experience.querySelector('span[aria-hidden]')).not.toBeNull());
    act(() => setSettingsAttention('experience', false));
  });
});

describe('W23-A: daily summary, SMS sign-in and the policy banner', () => {
  it('saves the daily summary choice and its hour with the profile', async () => {
    let patch: unknown;
    server.use(
      ...base(), http.get('/api/v1/notifications/preferences', () => HttpResponse.json({ data: [] })),
      http.patch('/api/v1/me/profile', async ({ request }) => { patch = await request.json(); return HttpResponse.json({ data: PROFILE }); }),
    );
    renderApp(<NotificationsSettingsPage />, { msgs });
    await userEvent.click(await screen.findByRole('switch', { name: 'Send me a daily summary email' }));
    expect(await screen.findByText('Send at')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /^Save/ }));
    await waitFor(() => expect(patch).toEqual({ preferences: { notifications: { summary: { on: true } } } }));
  });

  it('turns SMS on by saving the number, sending a code and confirming it', async () => {
    const calls: string[] = [];
    server.use(
      ...base(),
      http.get('/api/v1/me/security/passkeys', () => HttpResponse.json({ data: [] })),
      http.get('/api/v1/me/security/sessions', () => HttpResponse.json({ data: [] })),
      http.get('/api/v1/me/security/activity', () => HttpResponse.json({ data: [] })),
      http.put('/api/v1/me/security/sms/phone', async ({ request }) => { calls.push(`phone ${JSON.stringify(await request.json())}`); return new HttpResponse(null, { status: 204 }); }),
      http.post('/api/v1/me/security/sms/send', () => { calls.push('send'); return new HttpResponse(null, { status: 204 }); }),
      http.post('/api/v1/me/security/sms/enable', async ({ request }) => { calls.push(`enable ${JSON.stringify(await request.json())}`); return new HttpResponse(null, { status: 204 }); }),
    );
    renderApp(<ProfileSecurityPage />, { msgs });
    await userEvent.type(await screen.findByLabelText('Mobile number'), '+2348012345678');
    await userEvent.click(screen.getByRole('button', { name: 'Send a code' }));
    await userEvent.type(await screen.findByLabelText('6-digit code from the text'), '123456');
    await userEvent.click(screen.getByRole('button', { name: 'Turn on' }));
    await waitFor(() => expect(calls).toEqual(['phone {"phone":"+2348012345678"}', 'send', 'enable {"code":"123456"}']));
  });

  it('explains a password-expiry redirect with a banner instead of an error', async () => {
    const nav = await import('@/test/navigation-mock');
    nav.search.set('required', 'password');
    try {
      server.use(...base(), http.get('/api/v1/me/security/passkeys', () => HttpResponse.json({ data: [] })), http.get('/api/v1/me/security/sessions', () => HttpResponse.json({ data: [] })), http.get('/api/v1/me/security/activity', () => HttpResponse.json({ data: [] })));
      renderApp(<ProfileSecurityPage />, { msgs });
      expect(await screen.findByText('Your password has expired')).toBeInTheDocument();
    } finally {
      nav.search.delete('required');
    }
  });
});
