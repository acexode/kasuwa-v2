import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setAccessToken, setTenant } from '@/lib/api';
import { server } from '@/test/msw';
import { messages, renderApp } from '@/test/render';
import compliance from '../../../messages/en/compliance.json';
import privacy from '../../../messages/en/privacy.json';
import audit from '../../../messages/en/audit.json';
import settingsCompliance from '../../../messages/en/settingsCompliance.json';
import settingsNav from '../../../messages/en/settingsNav.json';
import wsettings from '../../../messages/en/wsettings.json';
import w23d from '../../../messages/en/w23d.json';
import { AuditPage, changeDetail, describe as describeEvent, windowStart, type AuditRow } from '../settings/audit/audit-page';
import { checklist, LegalPage, type Legal } from '../settings/privacy/legal-page';
import { DsarPage, dsarFigures, type Dsar } from '../privacy/dsar-page';
import { ConsentPage, pct, WindowBar } from './consent-page';
import { countryParts, minutesOf } from './cp-ui';
import { DndPage, sinceLabel } from './dnd-page';
import { EncryptionPage, looksSensitive } from './encryption-page';
import { RegistersPage } from './registers-page';
import { RetentionPage } from './retention-page';
import '../settings/nav/pages';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/acme/settings/compliance', useParams: () => ({ tenant: 'acme' }) };
});

const msgs = { ...messages, compliance, privacy, audit, settingsCompliance, settingsNav, wsettings, w23d };
const common = [
  http.post('/api/v1/auth/refresh', () => HttpResponse.json({ accessToken: 'jwt' })),
  http.get('/api/v1/auth/me', () => HttpResponse.json({ data: { user: { id: 'u1', email: 'ada@acme.test', name: 'Ada' }, memberships: [{ memberId: 'm1', status: 'active', tenant: { id: 't1', slug: 'acme', name: 'Acme' } }] } })),
  http.get('/api/v1/admin/access', () => HttpResponse.json({ data: { isInstanceAdmin: false } })),
];
beforeEach(() => { setAccessToken(null); server.use(...common); });
setTenant('acme');

const SETTINGS = { optInMode: true, defaultCountry: 'NG', defaultTimezone: 'Africa/Lagos', regime: 'NDPA', quietHours: { GH: { start: '09:00', end: '18:00' } }, dsarDays: {} };
const SUMMARY = {
  contacts: 200, whatsappOptIn: 130, smsOptIn: 176, noConsentRecord: 12,
  sources: [{ source: 'web-form', count: 41 }, { source: 'whatsapp-reply', count: 26 }],
  dnd: { total: 14, ncc: 12, customerRequest: 2, tenant: 0, lastNccAt: '2026-11-20T06:00:00Z' },
};

describe('catalog use', () => {
  const load = (loc: string): Record<string, unknown> => JSON.parse(readFileSync(join(__dirname, '../../../messages', loc, 'settingsCompliance.json'), 'utf8')) as Record<string, unknown>;
  const has = (o: Record<string, unknown>, path: string): boolean => path.split('.').reduce<unknown>((acc, k) => (acc && typeof acc === 'object' ? (acc as Record<string, unknown>)[k] : undefined), o) !== undefined;
  const files = [
    ...readdirSync(__dirname).filter((f) => /\.tsx$/.test(f) && !/\.test\./.test(f)).map((f) => join(__dirname, f)),
    join(__dirname, '../privacy/dsar-page.tsx'), join(__dirname, '../settings/audit/audit-page.tsx'), join(__dirname, '../settings/privacy/legal-page.tsx'),
  ];
  it.each(files.map((f) => [f.slice(join(__dirname, '..').length + 1), f]))('every settingsCompliance key in %s exists in en, fr and pcm', (_n, file) => {
    const src = readFileSync(file!, 'utf8');
    if (!/useTranslations\('settingsCompliance'\)/.test(src)) return;
    // audit-page also uses the older `audit` namespace as `t`; only `ts` is ours there.
    const fn = /useTranslations\('audit'\)/.test(src) ? 'ts' : 't|ts';
    const keys = [...src.matchAll(new RegExp(`\\b(?:${fn})\\('([A-Za-z0-9_.]+)'`, 'g'))].map((m) => m[1]!).filter((k) => !/^(compliance|privacy|audit)\./.test(k));
    const en = load('en');
    const fr = load('fr');
    const pcm = load('pcm');
    for (const k of keys) {
      if (/^audit\.(kinds|when)\.|^(consent\.)?regimes\./.test(k)) continue;
      expect(has(en, k), `en ${k}`).toBe(true);
      expect(has(fr, k), `fr ${k}`).toBe(true);
      expect(has(pcm, k), `pcm ${k}`).toBe(true);
    }
  });
});

describe('helpers', () => {
  it('pct is a whole percent and 0 for nobody', () => {
    expect(pct(130, 200)).toBe(65);
    expect(pct(0, 0)).toBe(0);
  });
  it('minutesOf reads HH:MM and falls back', () => {
    expect(minutesOf('08:30', 0)).toBe(510);
    expect(minutesOf(undefined, 480)).toBe(480);
  });
  it('countryParts turns a code into a name and leaves a name alone', () => {
    expect(countryParts('ng', 'en')).toEqual({ code: 'NG', name: 'Nigeria' });
    expect(countryParts('United States', 'en')).toEqual({ code: null, name: 'United States' });
  });
  it('sinceLabel says Today for today only', () => {
    const now = new Date('2026-11-30T12:00:00Z');
    expect(sinceLabel('2026-11-30T05:00:00Z', 'en', now).today).toBe(true);
    expect(sinceLabel('2026-11-27T05:00:00Z', 'en', now)).toEqual({ today: false, text: '27 Nov' });
  });
  it('looksSensitive reads field names, not types', () => {
    expect(looksSensitive({ field: 'dateOfBirth', label: 'Date of birth' })).toBe(true);
    expect(looksSensitive({ field: 'bankAccount', label: 'Bank account number' })).toBe(true);
    expect(looksSensitive({ field: 'nickname', label: 'Nickname' })).toBe(false);
  });
  it('windowStart gives local midnight for today and nothing for any time', () => {
    const now = new Date(2026, 10, 30, 15, 0);
    expect(new Date(windowStart('today', now)).getHours()).toBe(0);
    expect(new Date(windowStart('7d', now)).getDate()).toBe(24);
    expect(windowStart('any', now)).toBe('');
  });
  it('WindowBar sizes the window against 24 hours', () => {
    const { container } = renderApp(<WindowBar start="06:00" end="18:00" />, { msgs });
    const fill = container.querySelector('span span') as HTMLElement;
    expect(fill.style.left).toBe('25%');
    expect(fill.style.width).toBe('50%');
  });
});

describe('Consent and quiet hours', () => {
  const handlers = (put?: (b: unknown) => void) => [
    http.get('/api/v1/consent/settings', () => HttpResponse.json({ data: SETTINGS })),
    http.get('/api/v1/consent/summary', () => HttpResponse.json({ data: SUMMARY })),
    http.get('/api/v1/consent/optin-summary', () => HttpResponse.json({ data: { pending: 2, confirmed: 5, failed: 0, available: true } })),
    http.put('/api/v1/consent/settings', async ({ request }) => { put?.(await request.json()); return HttpResponse.json({ data: SETTINGS }); }),
  ];

  it('shows the real figures, the sources and the basis table', async () => {
    server.use(...handlers());
    renderApp(<ConsentPage />, { msgs });
    expect(await screen.findByText('65%')).toBeInTheDocument();
    expect(screen.getByText('88%')).toBeInTheDocument();
    expect(screen.getByText('130 people')).toBeInTheDocument();
    expect(screen.getByText('web-form')).toBeInTheDocument();
    expect(screen.getByText('Why we may message')).toBeInTheDocument();
    expect(screen.getByText('Legitimate interest')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /Send opt-in request to 12/ })).toBeEnabled();
    expect(await screen.findByText(/2 waiting · 5 confirmed in 30 days/)).toBeInTheDocument();
  });

  it('sends opt-in requests on the chosen channel and reports what happened', async () => {
    let body: unknown;
    server.use(
      ...handlers(),
      http.post('/api/v1/consent/optin-requests', async ({ request }) => { body = await request.json(); return HttpResponse.json({ data: { requested: 12, sent: 9, skippedNoAddress: 3, alreadyConsented: 0, failed: 0 } }); }),
    );
    renderApp(<ConsentPage />, { msgs });
    await userEvent.click(await screen.findByRole('button', { name: /Send opt-in request to 12/ }));
    await userEvent.click(await screen.findByRole('button', { name: 'Send requests' }));
    expect(await screen.findByText('9 requests sent')).toBeInTheDocument();
    expect(screen.getByText('3 had no address for this channel')).toBeInTheDocument();
    expect(body).toEqual({ channel: 'EMAIL' });
  });

  it('stages a change behind the save bar and saves the whole settings', async () => {
    let body: Record<string, unknown> | undefined;
    server.use(...handlers((b) => { body = b as Record<string, unknown>; }));
    renderApp(<ConsentPage />, { msgs });
    const toggle = await screen.findByRole('switch', { name: 'Marketing needs recorded consent' });
    expect(screen.queryByRole('region', { name: 'Unsaved changes' })).toBeNull();
    await userEvent.click(toggle);
    const bar = await screen.findByRole('region', { name: 'Unsaved changes' });
    expect(within(bar).getByText('Law settings changed')).toBeInTheDocument();
    await userEvent.click(within(bar).getByRole('button', { name: /^Save/ }));
    await waitFor(() => expect(body?.optInMode).toBe(false));
    expect(body?.quietHours).toEqual(SETTINGS.quietHours);
  });

  it('edits a country window and adds a country', async () => {
    let body: { quietHours?: Record<string, { start?: string; end?: string }> } | undefined;
    server.use(...handlers((b) => { body = b as typeof body; }));
    renderApp(<ConsentPage />, { msgs });
    await userEvent.click(await screen.findByRole('button', { name: 'Edit hours for Ghana' }));
    const opens = screen.getByLabelText('Opens');
    await userEvent.clear(opens);
    await userEvent.type(opens, '10:00');
    expect(await screen.findByText('1 country changed')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /^Save/ }));
    await waitFor(() => expect(body?.quietHours?.GH).toEqual({ start: '10:00', end: '18:00' }));
  });
});

describe('Do not disturb', () => {
  it('lists numbers with their reason, adds numbers and syncs the registry', async () => {
    let added: unknown;
    let synced = false;
    server.use(
      http.get('/api/v1/consent/summary', () => HttpResponse.json({ data: SUMMARY })),
      http.get('/api/v1/consent/dnd', () => HttpResponse.json({ data: [
        { id: 'd1', e164: '+2348031234567', source: 'NCC', reason: null, createdAt: '2026-11-10T00:00:00Z' },
        { id: 'd2', e164: '+2348055550101', source: 'CUSTOMER_REQUEST', reason: 'Replied STOP on SMS', createdAt: '2026-11-11T00:00:00Z' },
      ], totalCount: 14 })),
      http.post('/api/v1/consent/dnd', async ({ request }) => { added = await request.json(); return HttpResponse.json({ data: { total: 1, added: 1, updated: 0, invalid: [] } }); }),
      http.post('/api/v1/consent/dnd/sync-registry', () => { synced = true; return HttpResponse.json({ data: { total: 0, added: 0, updated: 0, invalid: [] } }); }),
    );
    renderApp(<DndPage />, { msgs });
    expect(await screen.findByText('+234 803 123 4567')).toBeInTheDocument();
    expect(screen.getByText('NCC · full DND')).toBeInTheDocument();
    expect(screen.getByText('Replied STOP on SMS')).toBeInTheDocument();
    expect(screen.getByText('2 of 14 shown')).toBeInTheDocument();
    expect(await screen.findByText('Synced')).toBeInTheDocument();
    expect(screen.getByText('Not counted yet')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Sync now' }));
    await waitFor(() => expect(synced).toBe(true));

    await userEvent.click(screen.getAllByRole('button', { name: 'Add numbers' })[0]!);
    await userEvent.type(await screen.findByLabelText('Phone numbers'), '08055550101, 08031112222');
    await userEvent.click(screen.getByRole('button', { name: 'Add to DND list' }));
    await waitFor(() => expect(added).toEqual({ numbers: ['08055550101', '08031112222'], source: 'TENANT' }));
    expect(await screen.findByText('1 added, 0 refreshed, 0 not valid')).toBeInTheDocument();
  });

  it('removes a number after confirming', async () => {
    let removed = '';
    server.use(
      http.get('/api/v1/consent/summary', () => HttpResponse.json({ data: SUMMARY })),
      http.get('/api/v1/consent/dnd', () => HttpResponse.json({ data: [{ id: 'd1', e164: '+2348031234567', source: 'TENANT', reason: null, createdAt: '2026-11-10T00:00:00Z' }], totalCount: 1 })),
      http.delete('/api/v1/consent/dnd/d1', () => { removed = 'd1'; return new HttpResponse(null, { status: 204 }); }),
    );
    renderApp(<DndPage />, { msgs });
    await userEvent.click(await screen.findByRole('button', { name: 'Number actions' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Remove' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Remove', hidden: false }));
    await waitFor(() => expect(removed).toBe('d1'));
  });
});

describe('Retention and legal holds', () => {
  const policy = { id: 'p1', name: 'Delete old notes', objectApiName: 'note', ageField: 'createdAt', ageDays: 1825, action: 'DELETE', isActive: true, lastRunAt: null, criteria: null };
  const hold = { id: 'h1', name: 'Eko billing dispute', scopeType: 'PERSON', targetObject: null, targetId: 'x1', scopeProgrammeId: null, reason: 'Open claim', status: 'ACTIVE', placedAt: '2026-11-12T00:00:00Z', releasedAt: null, releaseReason: null, createdBy: { name: 'Ada' } };
  const base = [
    http.get('/api/v1/records/retentionPolicy', () => HttpResponse.json({ data: [policy] })),
    http.get('/api/v1/records/legalHold', () => HttpResponse.json({ data: [hold] })),
    http.get('/api/v1/compliance/certificates', () => HttpResponse.json({ data: [{ id: 'abcdef12-0000', kind: 'dsar_erasure', subject: 'Femi Ojo', hash: 'h', createdAt: '2026-11-24T00:00:00Z', body: {} }] })),
  ];

  it('shows rules, holds and certificates and switches a rule off', async () => {
    let patch: unknown;
    server.use(...base, http.patch('/api/v1/records/retentionPolicy/p1', async ({ request }) => { patch = await request.json(); return HttpResponse.json({ data: {} }); }));
    renderApp(<RetentionPage />, { msgs });
    expect(await screen.findByText('Delete old notes')).toBeInTheDocument();
    expect(screen.getByText('note · Delete · older than 1825 days')).toBeInTheDocument();
    expect(screen.getByText('Legal holds · 1 active')).toBeInTheDocument();
    expect(screen.getByText('Eko billing dispute')).toBeInTheDocument();
    expect(screen.getByText('A person · Open claim · placed by Ada · 12 Nov')).toBeInTheDocument();
    expect(screen.getByText('Erasure · Femi Ojo')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('switch', { name: 'Delete old notes is active' }));
    await waitFor(() => expect(patch).toEqual({ isActive: false }));
  });

  it('creates a rule, places a hold and releases it with a reason', async () => {
    let rule: unknown;
    let placed: unknown;
    let released: unknown;
    server.use(
      ...base,
      http.post('/api/v1/records/retentionPolicy', async ({ request }) => { rule = await request.json(); return HttpResponse.json({ data: {} }); }),
      http.post('/api/v1/compliance/legal-holds', async ({ request }) => { placed = await request.json(); return HttpResponse.json({ data: {} }); }),
      http.post('/api/v1/compliance/legal-holds/h1/release', async ({ request }) => { released = await request.json(); return HttpResponse.json({ data: {} }); }),
    );
    renderApp(<RetentionPage />, { msgs });
    await userEvent.click(await screen.findByRole('button', { name: 'New rule' }));
    await userEvent.type(await screen.findByLabelText('Name'), 'Tidy tasks');
    await userEvent.click(screen.getByRole('button', { name: 'Create' }));
    await waitFor(() => expect(rule).toMatchObject({ name: 'Tidy tasks', objectApiName: 'note', ageDays: 365, action: 'DELETE' }));

    await userEvent.click(screen.getByRole('button', { name: 'Place a hold' }));
    await userEvent.type(await screen.findByLabelText('Name'), 'Dispute');
    await userEvent.type(screen.getByLabelText('Record id'), '0190aaaa-bbbb-7ccc-8ddd-eeeeffff0001');
    await userEvent.click(screen.getByRole('button', { name: 'Place hold' }));
    await waitFor(() => expect(placed).toMatchObject({ name: 'Dispute', scopeType: 'PERSON', targetId: '0190aaaa-bbbb-7ccc-8ddd-eeeeffff0001' }));

    await userEvent.click(screen.getByRole('button', { name: 'Release' }));
    await userEvent.type(await screen.findByLabelText('Why is it being released?'), 'Settled');
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Release' }));
    await waitFor(() => expect(released).toEqual({ reason: 'Settled' }));
  });

  it('previews a rule with a dry run', async () => {
    let body: unknown;
    server.use(...base, http.post('/api/v1/compliance/retention/policies/p1/run', async ({ request }) => {
      body = await request.json();
      return HttpResponse.json({ data: { policyName: 'Delete old notes', dryRun: true, cutoff: '', matched: 5, heldCount: 1, eligible: 4, deleted: 0, anonymised: 0, failed: 0, truncated: false, certificateId: null, sampleIds: [] } });
    }));
    renderApp(<RetentionPage />, { msgs });
    await userEvent.click(await screen.findByRole('button', { name: 'Rule actions' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Preview' }));
    await waitFor(() => expect(body).toEqual({ dryRun: true }));
    expect(await screen.findByText('5 matched, 1 protected by legal hold, 4 eligible')).toBeInTheDocument();
  });
});

describe('Encryption', () => {
  const FIELDS = [
    { object: 'person', objectLabel: 'Contacts', field: 'dateOfBirth', label: 'Date of birth', type: 'TEXT', encrypted: false },
    { object: 'person', objectLabel: 'Contacts', field: 'phone', label: 'Mobile', type: 'PHONES', encrypted: false },
    { object: 'payment', objectLabel: 'Payments', field: 'cardLast4', label: 'Card last 4', type: 'TEXT', encrypted: true },
    { object: 'person', objectLabel: 'Contacts', field: 'nickname', label: 'Nickname', type: 'TEXT', encrypted: false },
  ];
  it('flags sensitive fields, hides ordinary ones and applies the staged switches on save', async () => {
    const puts: string[] = [];
    server.use(
      http.get('/api/v1/compliance/encrypted-fields', () => HttpResponse.json({ data: FIELDS })),
      http.get('/api/v1/compliance/key-rotation', () => HttpResponse.json({ data: { keyVersion: 1, lastRotatedAt: null, rotation: null } })),
      http.get('/api/v1/workspace/legal', () => HttpResponse.json({ data: { dataProcessingRegion: 'Lagos, Nigeria' } })),
      http.put('/api/v1/compliance/encrypted-fields/:object/:field', ({ params }) => { puts.push(`${String(params.object)}.${String(params.field)}`); return HttpResponse.json({ data: {} }); }),
    );
    renderApp(<EncryptionPage />, { msgs });
    expect(await screen.findByText('Date of birth')).toBeInTheDocument();
    expect(screen.getByText(/We found 1 field that looks sensitive/)).toBeInTheDocument();
    expect(await screen.findByText('AES-256-GCM · stored in Lagos, Nigeria')).toBeInTheDocument();
    expect(screen.queryByText('Nickname')).toBeNull();
    expect(screen.getByText('Showing fields that could hold personal data · 3 of 4 fields')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Rotate key' })).toBeEnabled();

    await userEvent.click(screen.getByRole('switch', { name: 'Encrypt Date of birth on Contacts' }));
    const bar = await screen.findByRole('region', { name: 'Unsaved changes' });
    expect(within(bar).getByText('1 field to encrypt')).toBeInTheDocument();
    await userEvent.click(within(bar).getByRole('button', { name: /^Save/ }));
    await userEvent.click(await screen.findByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(puts).toEqual(['person.dateOfBirth']));
  });
});

describe('Key rotation', () => {
  it('starts a rotation after confirming and shows progress while it runs', async () => {
    let started = false;
    server.use(
      http.get('/api/v1/compliance/encrypted-fields', () => HttpResponse.json({ data: [] })),
      http.get('/api/v1/compliance/key-rotation', () => HttpResponse.json({ data: { keyVersion: started ? 2 : 1, lastRotatedAt: null, rotation: started ? { id: 'r1', status: 'running', total: 200, processed: 50, error: null } : null } })),
      http.post('/api/v1/compliance/key-rotation', () => { started = true; return HttpResponse.json({ data: { id: 'r1', status: 'running', total: 200, processed: 0, error: null } }, { status: 202 }); }),
    );
    renderApp(<EncryptionPage />, { msgs });
    await userEvent.click(await screen.findByRole('button', { name: 'Rotate key' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Rotate key', hidden: false }).then(async () => (await screen.findAllByRole('button', { name: 'Rotate key' })).at(-1)!));
    expect(await screen.findByText('50 of 200 values re-encrypted')).toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '25');
  });
});

describe('Data-subject requests', () => {
  const req = (over: Partial<Dsar>): Dsar => ({
    id: 'r1', personId: 'p1', type: 'ERASURE', regime: 'NDPA', status: 'RECEIVED', identityStatus: 'PENDING', requesterName: 'Kunle Bakare', requesterEmail: 'kunle@sahel.ng',
    receivedAt: '2026-11-01T00:00:00Z', dueAt: '2026-12-01T00:00:00Z', completedAt: null, notes: null, certificateId: null, clock: 'due_soon', result: null, ...over,
  });

  it('works out the four figures', () => {
    const now = new Date('2026-11-27T00:00:00Z');
    const f = dsarFigures([req({}), req({ id: 'r2', status: 'COMPLETED', identityStatus: 'VERIFIED', completedAt: '2026-11-07T00:00:00Z', certificateId: 'c1', dueAt: '2026-12-01T00:00:00Z' })], now);
    expect(f.open).toBe(1);
    expect(f.waiting).toBe(1);
    expect(f.dueSoon).toHaveLength(1);
    expect(f.avgDays).toBe(6);
    expect(f.allowed).toBe(30);
    expect(f.done).toBe(1);
    expect(f.certs).toBe(1);
  });

  it('shows the queue and the steps of the selected request, and verifies identity', async () => {
    let verified: unknown;
    server.use(
      http.get('/api/v1/privacy/dsar', () => HttpResponse.json({ data: [req({}), req({ id: 'r2', type: 'ACCESS', requesterName: 'Adaeze Okafor', status: 'IN_PROGRESS', identityStatus: 'VERIFIED' })] })),
      http.post('/api/v1/privacy/dsar/r1/identity', async ({ request }) => { verified = await request.json(); return HttpResponse.json({ data: {} }); }),
    );
    renderApp(<DsarPage />, { msgs });
    expect(await screen.findByText('Adaeze Okafor')).toBeInTheDocument();
    expect(screen.getAllByText('Email to kunle@sahel.ng').length).toBeGreaterThan(0);
    expect(screen.getByText('Waiting')).toBeInTheDocument();
    expect(screen.getByText('Check identity')).toBeInTheDocument();
    expect(screen.getByText('Erase and send certificate')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Mark identity verified' }));
    await waitFor(() => expect(verified).toEqual({ status: 'VERIFIED' }));
    // picking another row switches the side panel
    await userEvent.click(screen.getByRole('button', { name: 'Open request of Adaeze Okafor' }));
    expect(await screen.findByText('Export and send')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Build data export' })).toBeEnabled();
  });

  it('logs a new request', async () => {
    let body: unknown;
    server.use(
      http.get('/api/v1/privacy/dsar', () => HttpResponse.json({ data: [] })),
      http.post('/api/v1/privacy/dsar', async ({ request }) => { body = await request.json(); return HttpResponse.json({ data: {} }); }),
    );
    renderApp(<DsarPage />, { msgs });
    await userEvent.click(await screen.findByRole('button', { name: 'Log a request' }));
    await userEvent.type(await screen.findByLabelText('Requester name'), 'Ada');
    await userEvent.click(screen.getByRole('button', { name: 'Create' }));
    await waitFor(() => expect(body).toMatchObject({ type: 'ACCESS', requesterName: 'Ada' }));
  });
});

describe('Registers', () => {
  it('lists transfers and sub-processors and adds a transfer', async () => {
    let body: Record<string, unknown> | undefined;
    server.use(
      http.get('/api/v1/consent/settings', () => HttpResponse.json({ data: SETTINGS })),
      http.get('/api/v1/compliance/registers/transfers', () => HttpResponse.json({ data: [{ id: 't1', destinationCountry: 'US', recipient: 'Anthropic', dataCategories: ['Messages'], purpose: 'AI assistant replies', mechanism: 'CONTRACT_CLAUSES', status: 'ACTIVE' }] })),
      http.get('/api/v1/compliance/registers/sub-processors', () => HttpResponse.json({ data: [
        { id: 's1', name: 'Termii', country: 'NG', purpose: 'SMS delivery', dataCategories: [], dpaSigned: true, status: 'ACTIVE' },
        { id: 's2', name: 'Zoho', country: 'IN', purpose: 'Accounting sync', dataCategories: [], dpaSigned: false, status: 'ACTIVE' },
      ] })),
      http.get('/api/v1/compliance/registers/dpias', () => HttpResponse.json({ data: [] })),
      http.get('/api/v1/compliance/registers/dpas', () => HttpResponse.json({ data: [] })),
      http.get('/api/v1/compliance/registers/dpia-templates', () => HttpResponse.json({ data: [] })),
      http.get('/api/v1/compliance/registers/dpa-templates', () => HttpResponse.json({ data: [] })),
      http.put('/api/v1/compliance/registers/transfers', async ({ request }) => { body = (await request.json()) as Record<string, unknown>; return HttpResponse.json({ data: {} }); }),
    );
    renderApp(<RegistersPage />, { msgs });
    expect(await screen.findByText('Data leaving Nigeria')).toBeInTheDocument();
    expect(await screen.findByText('Anthropic')).toBeInTheDocument();
    expect(screen.getByText('United States')).toBeInTheDocument();
    expect(screen.getByText('Contract clauses')).toBeInTheDocument();
    expect(screen.getByText('Signed')).toBeInTheDocument();
    expect(screen.getByText('Not signed yet')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Add transfer' }));
    await userEvent.type(await screen.findByLabelText('Destination country'), 'GH');
    await userEvent.type(screen.getByLabelText('Recipient'), 'Accra Cloud');
    await userEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(body).toMatchObject({ destinationCountry: 'GH', recipient: 'Accra Cloud', mechanism: 'CONTRACT_CLAUSES' }));
  });
});

describe('Audit log', () => {
  const row = (over: Partial<AuditRow>): AuditRow => ({ id: 'e1', seq: 1, category: 'data', type: 'record.updated', actor: { type: 'user', id: 'u1', name: 'Ngozi Eze' }, object: 'opportunity', recordId: 'abcdef1234', payload: { changedFields: ['stage'], before: { stage: 'Proposal' }, after: { stage: 'Negotiation' } }, createdAt: '2026-11-30T21:14:00Z', ...over });

  it('writes the sentence and the before and after detail', () => {
    expect(describeEvent(row({}))).toEqual({ verb: 'changed stage of', target: 'opportunity abcdef12' });
    expect(changeDetail(row({}))).toBe('Proposal → Negotiation');
    expect(describeEvent(row({ type: 'auth.login', object: null, recordId: null, payload: {} }))).toEqual({ verb: 'signed in', target: '' });
    expect(describeEvent(row({ type: 'admin.payment_settlement_changed', object: null, recordId: null, payload: {} })).verb).toBe('changed payment settlement');
    expect(describeEvent(row({ type: 'admin.payment_settlement_changed', object: 'payment_settlement', recordId: null, payload: {} }))).toEqual({ verb: 'changed payment settlement', target: '' });
  });

  it('shows the chain banner, the events, expands one and filters by search', async () => {
    server.use(
      http.get('/api/v1/audit/settings', () => HttpResponse.json({ data: { retentionDays: 365 } })),
      http.get('/api/v1/audit/verify', () => HttpResponse.json({ data: { ok: true, checked: 1808, startSeq: 1 } })),
      http.get('/api/v1/audit/events', () => HttpResponse.json({ data: [row({}), row({ id: 'e2', seq: 2, category: 'access', type: 'sensitive_field.viewed', actor: { type: 'user', id: 'u2', name: 'Amaka Eze' }, object: 'payment', recordId: 'p1', payload: { field: 'cardLast4' } })], pageInfo: { endCursor: null, hasNextPage: false } })),
    );
    renderApp(<AuditPage />, { msgs });
    expect(await screen.findByText('Log is intact.')).toBeInTheDocument();
    expect(screen.getByText(/All 1,808 events link correctly/)).toBeInTheDocument();
    expect(await screen.findByText('Ngozi Eze')).toBeInTheDocument();
    expect(screen.getByText('Sensitive read')).toBeInTheDocument();
    expect(screen.getByText('Proposal → Negotiation')).toBeInTheDocument();
    expect(screen.getByText('2 events shown')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /Ngozi Eze changed stage of/ }));
    expect(await screen.findByText('Before')).toBeInTheDocument();
    expect(screen.getByText('Negotiation')).toBeInTheDocument();

    await userEvent.type(screen.getByPlaceholderText('Search people, records or events'), 'amaka');
    expect(screen.queryByText('Ngozi Eze')).toBeNull();
    expect(screen.getByText('1 event shown')).toBeInTheDocument();
  });

  it('says so when the chain is broken', async () => {
    server.use(
      http.get('/api/v1/audit/settings', () => HttpResponse.json({ data: { retentionDays: 365 } })),
      http.get('/api/v1/audit/verify', () => HttpResponse.json({ data: { ok: false, checked: 9, startSeq: 1, brokenAtSeq: 7, reason: 'hash mismatch' } })),
      http.get('/api/v1/audit/events', () => HttpResponse.json({ data: [], pageInfo: { endCursor: null, hasNextPage: false } })),
    );
    renderApp(<AuditPage />, { msgs });
    expect(await screen.findByText('Chain broken at event 7: hash mismatch')).toBeInTheDocument();
  });
});

describe('Legal and DPA', () => {
  const LEGAL: Legal = { privacyPolicyUrl: 'https://sahel.ng/privacy', termsUrl: null, dpaContactEmail: null, dataProcessingRegion: 'Lagos, Nigeria', dpaAcceptedAt: null, dpaAcceptedBy: null, dpoName: null, ndpcCategory: null, ndpcRegistrationNumber: null };

  it('builds the checklist from real state', () => {
    const t = (k: string, v?: Record<string, string | number>) => `${k}${v ? JSON.stringify(v) : ''}`;
    const items = checklist(LEGAL, [{ id: 's1', name: 'Zoho', country: 'IN', purpose: '', dataCategories: [], dpaSigned: false, status: 'ACTIVE' }], SUMMARY, t);
    expect(items.map((i) => `${i.key}:${i.ok}`)).toEqual(['dpa:false', 'dpo:false', 'policy:true', 'ncc:true', 'sub-s1:false', 'consent:false']);
  });

  it('saves the officer and registration details and accepts the agreement', async () => {
    let put: Record<string, unknown> | undefined;
    let accepted = false;
    server.use(
      http.get('/api/v1/workspace/legal', () => HttpResponse.json({ data: LEGAL })),
      http.put('/api/v1/workspace/legal', async ({ request }) => { put = (await request.json()) as Record<string, unknown>; return HttpResponse.json({ data: LEGAL }); }),
      http.post('/api/v1/workspace/legal/accept-dpa', () => { accepted = true; return HttpResponse.json({ data: LEGAL }); }),
      http.get('/api/v1/compliance/registers/sub-processors', () => HttpResponse.json({ data: [] })),
      http.get('/api/v1/consent/summary', () => HttpResponse.json({ data: SUMMARY })),
    );
    renderApp(<LegalPage />, { msgs });
    expect(await screen.findByText('Lagos, Nigeria')).toBeInTheDocument();
    expect(screen.getByText('Fixed at signup')).toBeInTheDocument();
    expect(await screen.findByText('DPA not accepted yet')).toBeInTheDocument();
    expect(screen.getByText('Privacy policy linked')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Data protection officer'), 'Halima Yusuf');
    await userEvent.type(screen.getByLabelText('NDPC registration number'), 'NDPC/1');
    await userEvent.click(await screen.findByRole('button', { name: /^Save/ }));
    await waitFor(() => expect(put?.dpoName).toBe('Halima Yusuf'));
    expect(put?.ndpcRegistrationNumber).toBe('NDPC/1');
    expect(put?.privacyPolicyUrl).toBe('https://sahel.ng/privacy');
    await userEvent.click(screen.getByRole('button', { name: 'Accept the agreement' }));
    await waitFor(() => expect(accepted).toBe(true));
  });
});
