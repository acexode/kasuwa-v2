import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { renderApp, messages } from '@/test/render';
import { server } from '@/test/msw';
import { setAccessToken } from '@/lib/api';
import { fromServer, toServerPatch } from '@/lib/preferences';
import { formatDate, formatDateTime, formatMoney, formatNumber, formatTime } from '@/lib/format';
import { installLocaleDefaults } from '@/lib/locale-defaults';
import experience from '../../../messages/en/experience.json';
import profileMsgs from '../../../messages/en/profile.json';
import appPreferences from '../../../messages/en/appPreferences.json';
import settingsNav from '../../../messages/en/settingsNav.json';
import wsettings from '../../../messages/en/wsettings.json';
import recordPage from '../../../messages/en/recordPage.json';
import { ExperiencePage } from './experience/experience-page';
import { SettingsShell } from './nav/settings-shell';
import { registerSettingsPage } from './nav/registry';
import './nav/pages';
import { cropSquare } from './profile/avatar';
import { ProfilePage, splitGiven } from './profile/profile-page';
import { AppPreferencesPage } from './preferences/app-preferences-page';

let pathname = '/acme/settings/experience';
vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => pathname, useParams: () => ({ tenant: 'acme' }) };
});

const msgs = { ...messages, experience, profile: profileMsgs, appPreferences, settingsNav, recordPage, wsettings };

const PROFILE = {
  id: 'u1', email: 'ada@acme.test', emailVerifiedAt: '2026-01-01T00:00:00Z', name: 'Ada Lovelace', givenNames: ['Ada'], familyName: 'Lovelace', avatarUrl: null,
  locale: 'en', timeZone: 'Africa/Lagos', preferences: {}, passwordChangedAt: '2026-01-01T00:00:00Z', permissionFlags: ['WORKSPACE', 'SECURITY'],
};

beforeEach(() => {
  setAccessToken(null);
  server.use(
    http.post('/api/v1/auth/refresh', () => HttpResponse.json({ accessToken: 'jwt' })),
    http.get('/api/v1/auth/me', () => HttpResponse.json({ data: { user: { id: 'u1', email: 'ada@acme.test', name: 'Ada Lovelace' }, memberships: [{ memberId: 'm1', status: 'active', tenant: { id: 't1', slug: 'acme', name: 'Acme' } }] } })),
    http.get('/api/v1/me/profile', () => HttpResponse.json({ data: PROFILE })),
    http.get('/api/v1/me/email-change', () => HttpResponse.json({ data: null })),
  );
});

describe('formats', () => {
  const d = '2026-03-10T23:30:00Z';
  it('orders dates by preference while keeping the month name localised', () => {
    const o = { locale: 'en', timeZone: 'Africa/Lagos' };
    expect(formatDate(d, { ...o, dateFormat: 'dmy', style: 'short' })).toBe('11/03/2026');
    expect(formatDate(d, { ...o, dateFormat: 'mdy', style: 'short' })).toBe('03/11/2026');
    expect(formatDate(d, { ...o, dateFormat: 'ymd', style: 'short' })).toBe('2026-03-11');
    expect(formatDate(d, { ...o, dateFormat: 'dmy' })).toBe('11 Mar 2026');
    expect(formatDate(d, { ...o, dateFormat: 'mdy' })).toBe('Mar 11, 2026');
    expect(formatDate(d, { ...o, dateFormat: 'auto' })).toBe('Mar 11, 2026');
  });

  it('honours 12 and 24 hour clocks and the time zone', () => {
    const o = { locale: 'en', timeZone: 'Africa/Lagos' };
    expect(formatTime(d, { ...o, timeFormat: '24h' })).toBe('00:30');
    expect(formatTime(d, { ...o, timeFormat: '12h' })).toMatch(/12:30\sAM/);
    expect(formatDateTime(d, { ...o, dateFormat: 'ymd', timeFormat: '24h' })).toBe('2026-03-11 00:30');
    expect(formatDateTime(d, { ...o, timeZone: 'America/New_York' })).toMatch(/Mar 10, 2026/);
  });

  it('applies number separators to numbers and money', () => {
    expect(formatNumber(1234567.5, { numberFormat: 'dot-comma', maximumFractionDigits: 1 })).toBe('1.234.567,5');
    expect(formatNumber(1234567.5, { numberFormat: 'apostrophe-dot', maximumFractionDigits: 1 })).toBe("1'234'567.5");
    expect(formatNumber(1234.5, { numberFormat: 'space-comma' })).toMatch(/^1\s234,5$/);
    expect(formatMoney({ amountMinor: '125000000', currencyCode: 'NGN' }, { numberFormat: 'dot-comma' })).toMatch(/1\.250\.000,00/);
    expect(formatNumber(1234.5, { locale: 'fr', numberFormat: 'auto' })).toMatch(/1\s234,5/);
  });
});

describe('locale defaults for legacy toLocale* calls', () => {
  it('follows the preferences when no locale is passed, and leaves explicit locales alone', () => {
    const when = new Date('2026-03-10T23:30:00Z');
    const off = installLocaleDefaults(() => ({ locale: 'en', timeZone: 'Africa/Lagos', dateFormat: 'ymd', timeFormat: '24h', numberFormat: 'dot-comma' }));
    try {
      expect(when.toLocaleString()).toBe('2026-03-11 00:30');
      expect(when.toLocaleTimeString()).toBe('00:30');
      expect(when.toLocaleDateString()).toBe('2026-03-11');
      expect((1234.5).toLocaleString()).toBe('1.234,5');
      expect((1234.5).toLocaleString(undefined, { style: 'currency', currency: 'NGN' })).toMatch(/1\.234,50/);
      expect(when.toLocaleDateString('en-US', { timeZone: 'UTC' })).toBe('3/10/2026');
      expect(new Date(NaN).toLocaleString()).toBe('Invalid Date');
    } finally {
      off();
    }
    expect((1234.5).toLocaleString()).not.toBe('1.234,5');
  });
});

describe('preference mapping', () => {
  it('reads the server shape with tenant fallbacks', () => {
    expect(fromServer({ timeZone: null, preferences: {} }, { currency: 'GHS', timeZone: 'Africa/Accra' })).toMatchObject({ currency: 'GHS', timeZoneSetting: 'Africa/Accra', dateFormat: 'auto', density: 'default' });
    expect(fromServer({ timeZone: 'Europe/Paris', preferences: { timeFormat: '24h', firstDayOfWeek: '1', labs: { x: true } } })).toMatchObject({ timeZoneSetting: 'Europe/Paris', timeFormat: '24h', firstDay: '1', labs: { x: true } });
  });

  it('migrates the legacy density: unversioned comfortable reads as default, versioned comfortable stays', () => {
    expect(fromServer({ preferences: { density: 'comfortable' } }).density).toBe('default');
    expect(fromServer({ preferences: { density: 'comfortable', densityVersion: 2 } }).density).toBe('comfortable');
    expect(fromServer({ preferences: { density: 'compact' } }).density).toBe('compact');
    expect(fromServer({ preferences: { density: 'default', densityVersion: 2 } }).density).toBe('default');
    expect(toServerPatch({ density: 'comfortable' }).preferences).toEqual({ density: 'comfortable', densityVersion: 2 });
  });

  it('builds a minimal PATCH body', () => {
    expect(toServerPatch({ timeFormat: '12h' })).toEqual({ preferences: { timeFormat: '12h' } });
    expect(toServerPatch({ timeZoneSetting: 'auto', theme: 'dark', locale: 'fr' })).toEqual({ locale: 'fr', timeZone: 'auto', preferences: { theme: 'dark' } });
  });
});

describe('experience page', () => {
  it('drafts a changed time format, previews it, and saves it with the bar', async () => {
    let body: unknown;
    server.use(http.patch('/api/v1/me/profile', async ({ request }) => { body = await request.json(); return HttpResponse.json({ data: PROFILE }); }));
    renderApp(<ExperiencePage />, { msgs });
    await userEvent.click(await screen.findByRole('combobox', { name: 'Time' }));
    await userEvent.click(await screen.findByRole('option', { name: '24-hour' }));
    expect(body).toBeUndefined(); // nothing is sent until Save
    expect(screen.getByTestId('preview-date').textContent).not.toMatch(/AM|PM/);
    await userEvent.click(await screen.findByRole('button', { name: /Save/ }));
    await waitFor(() => expect(body).toEqual({ preferences: { timeFormat: '24h' } }));
  });

  it('sets the theme from the appearance cards once saved', async () => {
    server.use(http.patch('/api/v1/me/profile', () => HttpResponse.json({ data: PROFILE })));
    renderApp(<ExperiencePage />, { msgs });
    await userEvent.click(await screen.findByRole('radio', { name: 'Dark' }));
    expect(screen.getByRole('radio', { name: 'Dark' }).getAttribute('aria-checked')).toBe('true');
    await userEvent.click(await screen.findByRole('button', { name: /Save/ }));
    await waitFor(() => expect(document.documentElement.dataset.theme).toBe('dark'));
  });

  it('discards a draft', async () => {
    renderApp(<ExperiencePage />, { msgs });
    await userEvent.click(await screen.findByRole('radio', { name: 'Light' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Discard' }));
    expect(screen.getByRole('radio', { name: 'Light' }).getAttribute('aria-checked')).toBe('false');
  });
});

describe('profile page', () => {
  it('shows the profile, supports several given names and saves the name', async () => {
    let body: unknown;
    server.use(http.patch('/api/v1/me/profile', async ({ request }) => { body = await request.json(); return HttpResponse.json({ data: { ...PROFILE, name: 'Ada Augusta' } }); }));
    renderApp(<ProfilePage />, { msgs });
    const given = await screen.findByLabelText('Given names');
    await waitFor(() => expect((given as HTMLInputElement).value).toBe('Ada'));
    expect((screen.getByLabelText('Email') as HTMLInputElement).value).toBe('ada@acme.test');
    await userEvent.clear(given);
    await userEvent.type(given, 'Ada Augusta');
    await userEvent.clear(screen.getByLabelText('Family name'));
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(body).toEqual({ givenNames: ['Ada', 'Augusta'], familyName: null, name: 'Ada Augusta' }));
  });

  it('only enables the password change when the new passwords match, then posts it', async () => {
    let body: unknown;
    server.use(http.post('/api/v1/me/password', async ({ request }) => { body = await request.json(); return HttpResponse.json({ data: { revoked: 1 } }, { status: 201 }); }));
    renderApp(<ProfilePage />, { msgs });
    const submit = await screen.findByRole('button', { name: 'Change password' });
    await userEvent.type(screen.getByLabelText('Current password'), 'old-password-1');
    await userEvent.type(screen.getByLabelText('New password'), 'a-new-passphrase');
    await userEvent.type(screen.getByLabelText('Confirm new password'), 'a-new-passphras');
    expect(screen.getByText('The passwords do not match.')).toBeTruthy();
    expect((submit as HTMLButtonElement).disabled).toBe(true);
    await userEvent.type(screen.getByLabelText('Confirm new password'), 'e');
    expect((submit as HTMLButtonElement).disabled).toBe(false);
    await userEvent.click(submit);
    await waitFor(() => expect(body).toEqual({ currentPassword: 'old-password-1', newPassword: 'a-new-passphrase', signOutOthers: true }));
  });

  it('splits given names on whitespace', () => {
    expect(splitGiven('  Mary   Ann ')).toEqual(['Mary', 'Ann']);
    expect(splitGiven('')).toEqual([]);
    expect(cropSquare(400, 200)).toEqual({ sx: 100, sy: 0, side: 200 });
  });
});

describe('app preferences page', () => {
  it('saves where records open', async () => {
    let body: unknown;
    server.use(http.patch('/api/v1/me/profile', async ({ request }) => { body = await request.json(); return HttpResponse.json({ data: PROFILE }); }));
    renderApp(<AppPreferencesPage />, { msgs });
    await userEvent.click(await screen.findByRole('combobox', { name: /Open records in/ }));
    await userEvent.click(await screen.findByRole('option', { name: 'Full page' }));
    await waitFor(() => expect(body).toEqual({ preferences: { openRecordsIn: 'page' } }));
  });
});

describe('settings shell', () => {
  it('groups pages under the nine design groups and hides flagged pages the member lacks', async () => {
    pathname = '/acme/settings/security/abc';
    registerSettingsPage({ group: 'workspace', id: 'test-only-flagged', label: 'Flagged page', href: (t) => `/${t}/settings/flagged`, flag: 'NOT_GRANTED', order: 9999 });
    renderApp(<SettingsShell tenant="acme"><p>body</p></SettingsShell>, { msgs });
    const nav = await screen.findAllByRole('navigation', { name: 'Settings' });
    const desktop = nav.find((n) => n.querySelector('[data-group]'))!;
    await waitFor(() => expect(within(desktop).queryByText('Flagged page')).toBeNull());
    const groups = [...desktop.querySelectorAll('[data-group]')].map((g) => g.getAttribute('data-group'));
    expect(groups).toEqual(['you', 'workspace', 'data', 'channels', 'layouts', 'integrations', 'compliance']);
    expect(within(desktop).getByText('Experience')).toBeTruthy();
    expect(within(desktop).getByText('Security policy').closest('a')?.getAttribute('aria-current')).toBe('page');
    expect(within(desktop).queryByText('Members')).toBeNull(); // WORKSPACE_MEMBERS not granted
    expect(within(desktop).getByText('Profile').closest('a')?.getAttribute('href')).toBe('/acme/settings/profile');
  });
});
