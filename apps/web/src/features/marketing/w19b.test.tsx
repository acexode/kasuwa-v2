import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import mktA from '../../../messages/en/mktA.json';
import mktB from '../../../messages/en/mktB.json';
import mktD from '../../../messages/en/mktD.json';
import qaSettings from '../../../messages/en/qaSettings.json';
import { setTenant } from '@/lib/api';
import { search } from '@/test/navigation-mock';
import { server } from '@/test/msw';
import { messages, renderApp } from '@/test/render';
import { SettingsQaPage } from '@/features/qa/settings-qa-page';
import { SendWindowEditor, windowDays } from '@/features/sequences/sequence-page';
import { JourneyBuilderPage } from './journey-builder-page';
import { SettingsMarketingPage } from './settings-marketing-page';
import intg from '../../../messages/en/intg.json';
import wsettings from '../../../messages/en/wsettings.json';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/acme/marketing/journeys/j1', useParams: () => ({ tenant: 'acme' }) };
});

const msgs = { ...messages, mktA, mktB, mktD, qaSettings, intg, wsettings };
const authed = (flags: string[]) => [
  http.post('/api/v1/auth/refresh', () => HttpResponse.json({ accessToken: 'jwt' })),
  http.get('/api/v1/auth/me', () => HttpResponse.json({ data: { user: { id: 'u1', email: 'ada@acme.test', name: 'Ada' }, memberships: [{ memberId: 'm1', status: 'active', tenant: { id: 't1', slug: 'acme', name: 'Acme' } }] } })),
  http.get('/api/v1/me/profile', () => HttpResponse.json({ data: { id: 'u1', email: 'ada@acme.test', name: 'Ada', phone: null, permissionFlags: flags, preferences: {} } })),
];

beforeEach(() => {
  setTenant('acme');
  for (const k of [...search.keys()]) search.delete(k);
});

describe('catalogs (W19-B)', () => {
  const root = join(__dirname, '../../../messages');
  type Json = { [k: string]: string | Json };
  const load = (loc: string, file: string): Json => JSON.parse(readFileSync(join(root, loc, `${file}.json`), 'utf8')) as Json;
  const flat = (o: Json, p = ''): [string, string][] => Object.entries(o).flatMap(([k, v]) => (typeof v === 'object' ? flat(v, `${p}${k}.`) : [[`${p}${k}`, v] as [string, string]]));
  const args = (s: string) => [...s.matchAll(/\{\s*([A-Za-z_]\w*)\s*[,}]/g)].map((m) => m[1]!).filter((a) => !['one', 'other', 'plural'].includes(a)).sort().join(',');
  it.each([['fr', 'qaSettings'], ['pcm', 'qaSettings'], ['fr', 'callCentre'], ['pcm', 'callCentre'], ['fr', 'telephony'], ['pcm', 'telephony']])('%s %s has every English key with the same ICU arguments', (loc, file) => {
    const en = Object.fromEntries(flat(load('en', file)));
    const tr = Object.fromEntries(flat(load(loc, file)));
    expect(Object.keys(tr).sort()).toEqual(Object.keys(en).sort());
    for (const [k, v] of Object.entries(en)) expect(args(tr[k]!), `${loc}/${file}/${k}`).toBe(args(v));
  });
});

describe('send window editor (item 12)', () => {
  const base = { start: '08:00', end: '18:00', timeZone: 'Africa/Lagos', weekdaysOnly: true };
  it('reads the days a window means, including windows saved before days existed', () => {
    expect(windowDays(base)).toEqual([1, 2, 3, 4, 5]);
    expect(windowDays({ ...base, weekdaysOnly: false })).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(windowDays({ ...base, days: [6, 0] })).toEqual([6, 0]);
  });

  it('changes the days, the hours and the time zone', async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    renderApp(<SendWindowEditor win={base} defaultZone="Africa/Accra" onChange={onChange} />, { msgs });
    expect(screen.getByRole('button', { name: 'Mon' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Sat' })).toHaveAttribute('aria-pressed', 'false');
    await user.click(screen.getByRole('button', { name: 'Sat' }));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ days: [1, 2, 3, 4, 5, 6], weekdaysOnly: false }));
    await user.click(screen.getByRole('button', { name: 'Mon' }));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ days: [2, 3, 4, 5], weekdaysOnly: false }));
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '09:30' } });
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ start: '09:30' }));
    expect(screen.getByText('The workspace time zone is Africa/Accra.')).toBeInTheDocument();
  });

  it('keeps at least one day open', async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    renderApp(<SendWindowEditor win={{ ...base, days: [3] }} onChange={onChange} />, { msgs });
    await user.click(screen.getByRole('button', { name: 'Wed' }));
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('Settings → Marketing default sender (item 15) and cap help (item 16)', () => {
  const settings = { defaultFromName: 'Acme News', defaultFromEmail: 'news@acme.ng', frequencyCapEnabled: true, frequencyCapMax: 3, windowDays: 7, currencyCode: 'NGN', budgets: { whatsapp: null, sms: null, email: null, events_ads: null }, spentMinor: { whatsapp: '0', sms: '0', email: '0', events_ads: '0' } };

  it('shows the saved sender, validates the address and saves it', async () => {
    let saved: Record<string, unknown> | undefined;
    server.use(...authed(['MARKETING_MANAGE']), http.get('/api/v1/marketing/settings', () => HttpResponse.json({ data: settings })), http.put('/api/v1/marketing/settings', async ({ request }) => { saved = (await request.json()) as Record<string, unknown>; return HttpResponse.json({ data: settings }); }));
    const user = userEvent.setup();
    renderApp(<SettingsMarketingPage />, { msgs });
    const email = await screen.findByLabelText('From address');
    expect(email).toHaveValue('news@acme.ng');
    expect(screen.getByLabelText('From name')).toHaveValue('Acme News');
    await user.clear(email);
    await user.type(email, 'nope');
    expect(screen.getByText('Enter a valid email address')).toBeInTheDocument();
    await user.clear(email);
    await user.type(email, 'hello@acme.ng');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(saved).toMatchObject({ defaultFromName: 'Acme News', defaultFromEmail: 'hello@acme.ng' }));
  });

  it('says that event reminders count toward the cap', async () => {
    server.use(...authed(['MARKETING_MANAGE']), http.get('/api/v1/marketing/settings', () => HttpResponse.json({ data: settings })));
    renderApp(<SettingsMarketingPage />, { msgs });
    expect(await screen.findByText(/Event reminders are marketing messages, so they count toward the cap/)).toBeInTheDocument();
  });
});

describe('Settings → QA (items 13, 14)', () => {
  const settings = (over: object = {}) => ({ longSilenceSeconds: 30, aiSecondOpinion: false, aiAvailable: false, defaultSilenceSeconds: 30, ...over });

  it('hides the AI switch when no provider is configured', async () => {
    server.use(...authed(['QA_MANAGE']), http.get('/api/v1/qa/settings', () => HttpResponse.json({ data: settings() })));
    renderApp(<SettingsQaPage />, { msgs });
    expect(await screen.findByLabelText('Seconds of silence')).toHaveValue('30');
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
  });

  it('shows the AI switch (off by default) when a provider is configured, and saves both settings', async () => {
    let saved: unknown;
    server.use(...authed(['QA_MANAGE']), http.get('/api/v1/qa/settings', () => HttpResponse.json({ data: settings({ aiAvailable: true }) })), http.put('/api/v1/qa/settings', async ({ request }) => { saved = await request.json(); return HttpResponse.json({ data: settings({ aiAvailable: true }) }); }));
    const user = userEvent.setup();
    renderApp(<SettingsQaPage />, { msgs });
    const sw = await screen.findByRole('switch', { name: 'Use AI to double-check borderline compliance matches' });
    expect(sw).toHaveAttribute('aria-checked', 'false');
    const secs = screen.getByLabelText('Seconds of silence');
    await user.clear(secs);
    await user.type(secs, '45');
    await user.click(sw);
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(saved).toEqual({ longSilenceSeconds: 45, aiSecondOpinion: true }));
  });

  it('refuses a silence outside 5 to 600 seconds', async () => {
    server.use(...authed(['QA_MANAGE']), http.get('/api/v1/qa/settings', () => HttpResponse.json({ data: settings() })));
    const user = userEvent.setup();
    renderApp(<SettingsQaPage />, { msgs });
    const secs = await screen.findByLabelText('Seconds of silence');
    await user.clear(secs);
    await user.type(secs, '2');
    expect(screen.getByText('Enter 5 to 600 seconds')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled();
  });

  it('is for QA managers only', async () => {
    server.use(...authed(['MARKETING_MANAGE']));
    renderApp(<SettingsQaPage />, { msgs });
    expect(await screen.findByText('Only QA managers can change QA settings.')).toBeInTheDocument();
  });
});

describe('journey versions (item 11)', () => {
  const def = (value: string) => ({ start: 's1', steps: [{ id: 's1', type: 'wait', settings: { days: 1 }, next: 's2' }, { id: 's2', type: 'update_field', settings: { field: 'jobTitle', value }, next: null }] });
  const journey = { id: 'j1', name: 'Welcome', status: 'active', entry: { kind: 'manual' }, definition: def('A'), goal: null };
  const live = { skippedWeek: 0, enrolled: 5, active: 3, goalReached: 1, steps: {}, exits: [], sends: 0, status: 'active', version: null, currentVersion: 2 };
  const handlers = (extra: { draft?: unknown; onPut?: (b: unknown) => void; onPublish?: () => void; onLive?: (v: string | null) => void } = {}) => [
    ...authed(['MARKETING_MANAGE']),
    http.get('/api/v1/records/journey/j1', () => HttpResponse.json({ data: journey })),
    http.get('/api/v1/marketing/journeys/j1/live', ({ request }) => { extra.onLive?.(new URL(request.url).searchParams.get('version')); return HttpResponse.json({ data: live }); }),
    http.get('/api/v1/marketing/journeys/j1/stats', () => HttpResponse.json({ data: { enrolled: 5, active: 3, goalReached: 1 } })),
    http.get('/api/v1/marketing/journeys/j1/versions', () => HttpResponse.json({ data: { current: 2, hasDraft: !!extra.draft, versions: [{ version: 2, publishedAt: '2026-12-02T10:00:00Z', steps: 2, entered: 2, active: 2, current: true }, { version: 1, publishedAt: '2026-12-01T10:00:00Z', steps: 2, entered: 3, active: 1, current: false }] } })),
    http.get('/api/v1/marketing/journeys/j1/draft', () => HttpResponse.json({ data: { version: 2, status: 'active', draft: extra.draft ?? null } })),
    http.put('/api/v1/marketing/journeys/j1/draft', async ({ request }) => { extra.onPut?.(await request.json()); return HttpResponse.json({ data: {} }); }),
    http.post('/api/v1/marketing/journeys/j1/publish-changes', () => { extra.onPublish?.(); return HttpResponse.json({ data: { version: 3 } }); }),
    http.get('/api/v1/records/segment', () => HttpResponse.json({ data: [] })),
    http.get('/api/v1/records/marketingForm', () => HttpResponse.json({ data: [] })),
    http.get('/api/v1/channels/templates', () => HttpResponse.json({ data: [] })),
    http.get('/api/v1/consent/quiet-hours', () => HttpResponse.json({ data: { window: { start: '21:00', end: '07:00', timeZone: 'Africa/Lagos' } } })),
    http.get('/api/v1/marketing/broadcasts/rate/:ch', () => HttpResponse.json({ data: { unitMinor: 1000, currencyCode: 'NGN' } })),
  ];

  it('shows the live version, and says edits publish as a new version', async () => {
    server.use(...handlers());
    renderApp(<JourneyBuilderPage id="j1" />, { msgs });
    expect(await screen.findByText('Version 2')).toBeInTheDocument();
    expect(screen.getByText(/Edits to a live journey publish as a new version; people already inside finish on the version they entered\./)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Publish changes' })).toBeDisabled();
  });

  it('loads a saved draft of the next version and publishes it', async () => {
    const published = vi.fn();
    const put = vi.fn();
    server.use(...handlers({ draft: { name: 'Welcome v3', entry: { kind: 'manual' }, definition: def('B'), goal: null }, onPublish: published, onPut: put }));
    const user = userEvent.setup();
    renderApp(<JourneyBuilderPage id="j1" />, { msgs });
    expect(await screen.findByText('Unpublished changes · draft of version 3')).toBeInTheDocument();
    expect(screen.getByLabelText('Journey name')).toHaveValue('Welcome v3');
    await user.click(screen.getByRole('button', { name: 'Publish changes' }));
    await waitFor(() => expect(published).toHaveBeenCalled());
    expect(put).toHaveBeenCalledWith(expect.objectContaining({ name: 'Welcome v3' }));
  });

  it('keeps edits to a live journey as a draft instead of saving over it', async () => {
    const put = vi.fn();
    let patched = false;
    server.use(...handlers({ onPut: put }), http.patch('/api/v1/records/journey/j1', () => { patched = true; return HttpResponse.json({ data: journey }); }));
    const user = userEvent.setup();
    renderApp(<JourneyBuilderPage id="j1" />, { msgs });
    const name = await screen.findByLabelText('Journey name');
    await user.type(name, ' 2');
    await waitFor(() => expect(put).toHaveBeenCalledWith(expect.objectContaining({ name: 'Welcome 2' })), { timeout: 3000 });
    expect(patched).toBe(false);
    expect(screen.getByRole('button', { name: 'Discard changes' })).toBeInTheDocument();
  });

  it('filters the results by version', async () => {
    const seen: (string | null)[] = [];
    server.use(...handlers({ onLive: (v) => seen.push(v) }));
    search.set('view', 'results');
    const user = userEvent.setup();
    renderApp(<JourneyBuilderPage id="j1" />, { msgs });
    const filter = await screen.findByRole('combobox', { name: 'Version' });
    await user.click(filter);
    await user.click(await screen.findByRole('option', { name: 'Version 1 · 3 entered' }));
    await waitFor(() => expect(seen).toContain('1'));
    expect(seen[0]).toBeNull();
  });
});
