import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import mktA from '../../../messages/en/mktA.json';
import mktB from '../../../messages/en/mktB.json';
import { setTenant } from '@/lib/api';
import { server } from '@/test/msw';
import { messages, renderApp } from '@/test/render';
import { FormBuilderPage } from '../forms/form-builder-page';
import { FormsPage } from '../forms/forms-page';
import { SequencePage, stepTitle } from '../sequences/sequence-page';
import { SequencesPage } from '../sequences/sequences-page';
import { EventPage } from './event-page';
import { EventsPage, placeLabel } from './events-page';
import { compactMoney } from './mkt-b-ui';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/acme/marketing/sequences', useParams: () => ({ tenant: 'acme' }) };
});

const msgs = { ...messages, mktA, mktB };
const noRefresh = http.post('/api/v1/auth/refresh', () => new HttpResponse(null, { status: 401 }));
beforeEach(() => setTenant('acme'));

describe('catalogs', () => {
  const root = join(__dirname, '../../../messages');
  type Json = { [k: string]: string | Json };
  const load = (loc: string): Json => JSON.parse(readFileSync(join(root, loc, 'mktB.json'), 'utf8')) as Json;
  const flat = (o: Json, p = ''): [string, string][] => Object.entries(o).flatMap(([k, v]) => (typeof v === 'object' ? flat(v, `${p}${k}.`) : [[`${p}${k}`, v] as [string, string]]));
  const args = (s: string) => [...s.matchAll(/\{\s*([A-Za-z_]\w*)\s*[,}]/g)].map((m) => m[1]!).filter((a) => !['one', 'other', 'plural'].includes(a)).sort().join(',');

  it.each(['fr', 'pcm'])('%s has every English key with the same ICU arguments, none empty', (loc) => {
    const en = Object.fromEntries(flat(load('en')));
    const tr = Object.fromEntries(flat(load(loc)));
    expect(Object.keys(tr).sort()).toEqual(Object.keys(en).sort());
    for (const [k, v] of Object.entries(en)) {
      expect(args(tr[k]!), `${loc}/${k}`).toBe(args(v));
      expect(tr[k]!.trim(), `${loc}/${k}`).not.toBe('');
    }
  });

  it('English strings contain no literal braces outside ICU arguments', () => {
    for (const [k, v] of flat(load('en'))) expect(v.replace(/\{[^{}]*(\{[^{}]*\}[^{}]*)*\}/g, ''), k).not.toMatch(/[{}]/);
  });

  it('every key used in the code exists in the English catalog', () => {
    const has = (key: string): boolean => key.split('.').reduce<unknown>((o, p) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[p] : undefined), mktB) !== undefined;
    for (const dir of ['sequences', 'forms', 'marketing']) {
      const folder = join(__dirname, '..', dir);
      for (const f of readdirSync(folder).filter((x) => x.endsWith('.tsx') && !x.endsWith('.test.tsx'))) {
        const src = readFileSync(join(folder, f), 'utf8');
        for (const decl of src.matchAll(/const (\w+) = useTranslations\('(mktB[^']*)'\)/g)) {
          const [, name, ns] = decl;
          const prefix = ns!.split('.').slice(1).join('.');
          // A file can declare `t` more than once (one per component): read each declaration's code up to the next one.
          const from = decl.index!;
          const next = [...src.matchAll(new RegExp(`const ${name} = useTranslations\\(`, 'g'))].map((x) => x.index!).find((i) => i > from) ?? src.length;
          for (const m of src.slice(from, next).matchAll(new RegExp(`\\b${name}\\(\\s*(?:'([^']+)'|\`([^\`]+)\`)`, 'g'))) {
            const key = m[1] ?? m[2]!;
            const dyn = key.indexOf('${');
            const full = (k: string) => [prefix, k].filter(Boolean).join('.');
            if (dyn === -1) expect(has(full(key)), `${f}: missing key "${full(key)}"`).toBe(true);
            else expect(has(full(key.slice(0, dyn).replace(/\.$/, ''))), `${f}: dynamic key prefix "${full(key)}"`).toBe(true);
          }
        }
      }
    }
  });
});

describe('helpers', () => {
  it('writes money compactly with a lower-case suffix and the currency sign', () => {
    expect(compactMoney('1420000000', 'NGN', 'en-GB')).toBe('₦14.2m');
    expect(compactMoney('900000', 'NGN', 'en-GB')).toBe('₦9.0k');
  });

  it('names a meeting link by its host', () => {
    expect(placeLabel('https://meet.google.com/abc-defg')).toBe('Google Meet');
    expect(placeLabel('The Zone, Gbagada')).toBe('The Zone, Gbagada');
    expect(placeLabel(null)).toBe('');
  });

  it('titles a step by its subject, task title or name', () => {
    expect(stepTitle({ kind: 'email', delayDays: 0, subject: 'Hello' }, 'x')).toBe('Hello');
    expect(stepTitle({ kind: 'call_task', delayDays: 0, title: 'Call them' }, 'x')).toBe('Call them');
    expect(stepTitle({ kind: 'whatsapp', delayDays: 0, name: 'Nudge' }, 'x')).toBe('Nudge');
    expect(stepTitle({ kind: 'sms', delayDays: 0 }, 'Untitled')).toBe('Untitled');
  });
});

describe('sequences', () => {
  it('lists sequences with the totals the API computed', async () => {
    server.use(
      noRefresh,
      http.get('/api/v1/marketing/sequences/overview', () => HttpResponse.json({ data: {
        sequences: [
          { id: 's1', name: 'New logistics leads', status: 'active', owner: 'Tunde Bello', kinds: ['email', 'whatsapp', 'call_task'], active: 38, enrolled: 40, replyRate: 31, meetings: 9, dueToday: 6 },
          { id: 's2', name: 'Re-engage quiet deals', status: 'paused', owner: 'Ngozi Eze', kinds: ['email'], active: 0, enrolled: 8, replyRate: null, meetings: 0, dueToday: 0 },
        ],
        totals: { people: 38, activeSequences: 1, replyRate: 34, replyDelta: 6, meetings: 15, dueToday: 8, calls: 6, manual: 2, myDue: 8 },
      } })),
    );
    renderApp(<SequencesPage />, { msgs });
    expect(await screen.findByText('New logistics leads')).toBeInTheDocument();
    expect(screen.getByText('Up 6 points on last month')).toBeInTheDocument();
    expect(screen.getByText('6 calls and 2 other tasks')).toBeInTheDocument();
    expect(screen.getByText('6 due today')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /My tasks · 8 due/ })).toBeInTheDocument();
    expect(screen.getByText('Paused')).toBeInTheDocument();
  });

  it('shows each step with its own counts and saves a rule change', async () => {
    let saved: { settings?: Record<string, unknown> } | undefined;
    server.use(
      noRefresh,
      http.get('/api/v1/marketing/sequences/s1/detail', () => HttpResponse.json({ data: {
        sequence: { id: 's1', name: 'New logistics leads', status: 'active', owner: 'Tunde Bello', settings: { dailyLimitPerMailbox: 100, throttlePerMinute: 30, stopOnReply: true, quietHours: { start: '21:00', end: '07:00', timeZone: 'Africa/Lagos' } },
          steps: [{ kind: 'email', delayDays: 0, subject: 'Fleet tracking', body: 'Hi there' }, { kind: 'call_task', delayDays: 3, title: 'Call them', body: 'Use the script' }] },
        totals: { enrolled: 38, active: 30, replied: 12, replyRate: 32 },
        steps: [{ index: 0, day: 0, sent: 38, opened: 27, read: 0, replied: 5, created: 0, done: 0, due: 0 }, { index: 1, day: 3, sent: 0, opened: 0, read: 0, replied: 0, created: 19, done: 14, due: 5 }],
        people: [{ enrolmentId: 'e1', personId: 'p1', name: 'Bola Adeyemi', company: 'Sunvale Foods', status: 'active', stepIndex: 1, stopReason: null, days: 3, openTask: 'call', lastChannel: 'email', opened: true, read: false }],
      } })),
      http.patch('/api/v1/records/sequence/s1', async ({ request }) => { saved = (await request.json()) as typeof saved; return HttpResponse.json({ data: { id: 's1' } }); }),
    );
    renderApp(<SequencePage id="s1" />, { msgs });
    expect(await screen.findByText('Fleet tracking')).toBeInTheDocument();
    expect(screen.getByText('DAY 3')).toBeInTheDocument();
    expect(screen.getByText('38 sent')).toBeInTheDocument();
    expect(screen.getByText('71% opened')).toBeInTheDocument();
    expect(screen.getByText('19 created')).toBeInTheDocument();
    expect(screen.getByText('5 due today')).toBeInTheDocument();
    expect(screen.getByText('Call due')).toBeInTheDocument();
    expect(screen.getByText('Hold during quiet hours 21:00–07:00')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('switch', { name: 'Stop when a meeting is booked' }));
    await waitFor(() => expect(saved).toBeTruthy());
    expect(saved!.settings).toMatchObject({ stopOnMeeting: true, stopOnReply: true });
  });
});

const formRow = (over: Record<string, unknown>) => ({ id: 'f1', name: 'Order Hub demo request', slug: 'order-hub', status: 'published', type: 'lead_capture', views: 1840, submits: 240, conversion: 13, hosted: true, embedHosts: ['sahel.ng'], hasConsent: true, next: [{ kind: 'journey', name: 'Order Hub demo follow-up' }], ...over });

describe('forms', () => {
  it('lists forms with conversion, what follows and consent', async () => {
    server.use(
      noRefresh,
      http.get('/api/v1/marketing/forms/overview', () => HttpResponse.json({ data: { days: 30, forms: [formRow({}), formRow({ id: 'f2', name: 'After-call satisfaction', type: 'survey', hasConsent: false, next: [], embedHosts: [] }), formRow({ id: 'f3', name: 'lorem ipsum', status: 'draft', views: 0, submits: 0, conversion: null, hasConsent: false, next: [] })],
        totals: { submissions: 664, submissionsDelta: 22, newContacts: 418, matched: 246, viewToSubmit: 9.4, best: { name: 'Lagos CX meetup', conversion: 22.9 }, withoutConsent: 96, withoutConsentForm: 'After-call satisfaction' } } })),
    );
    renderApp(<FormsPage />, { msgs });
    expect(await screen.findByText('Order Hub demo request')).toBeInTheDocument();
    expect(screen.getByText('Last 30 days · up 22%')).toBeInTheDocument();
    expect(screen.getByText('After-call satisfaction has no consent field')).toBeInTheDocument();
    expect(screen.getByText('Hosted page + website')).toBeInTheDocument();
    expect(screen.getByText('Order Hub demo follow-up')).toBeInTheDocument();
    expect(screen.getByText('Missing')).toBeInTheDocument();
    expect(screen.getByText('Not published')).toBeInTheDocument();
  });

  it('builds a form: audience, notice and the field list reach the API', async () => {
    let body: { name?: string; target?: string; fields?: { label: string }[]; settings?: Record<string, unknown> } | undefined;
    server.use(
      noRefresh,
      http.post('/api/v1/records/marketingForm', async ({ request }) => { body = (await request.json()) as typeof body; return HttpResponse.json({ data: { id: 'new1' } }); }),
    );
    renderApp(<FormBuilderPage />, { msgs });
    await userEvent.type(await screen.findByLabelText('Form name'), 'Demo request');
    await userEvent.click(screen.getByRole('button', { name: 'Phone' }));
    await userEvent.click(screen.getByRole('button', { name: 'Email' }));
    await userEvent.click(screen.getByRole('tab', { name: 'Settings' }));
    await userEvent.click(screen.getByRole('combobox', { name: 'Submissions create' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Leads and contacts' }));
    await userEvent.click(screen.getByRole('combobox', { name: 'Lawful basis' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Legitimate interest' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() => expect(body).toBeTruthy());
    expect(body!.name).toBe('Demo request');
    expect(body!.target).toBe('lead');
    expect(body!.fields!.map((f) => f.label)).toEqual(['Phone number', 'Email']);
    expect(body!.settings).toMatchObject({ audience: 'lead_and_contact', privacyNotice: { lawfulBasis: 'LEGITIMATE_INTEREST' } });
  });

  it('opens an existing form on its selected field and shows where it saves', async () => {
    server.use(
      noRefresh,
      http.get('/api/v1/records/marketingForm', () => HttpResponse.json({ data: [{ id: 'f1', name: 'Order Hub demo request', slug: 'order-hub', status: 'published', target: 'lead', submitCount: 3, settings: { audience: 'lead', brand: { eyebrow: 'SAHEL', headline: 'Book a demo', button: 'Request my demo' } },
        fields: [{ key: 'fullName', label: 'Full name', type: 'text', required: true, mapTo: 'fullName' }, { key: 'whatsapp', label: 'WhatsApp number', type: 'phone', required: true, mapTo: 'phone', helper: 'We will confirm on WhatsApp.' }] }] })),
      http.get('/api/v1/marketing/forms/f1/summary', () => HttpResponse.json({ data: { views: 100, submissions: 13, conversion: 13, journeys: [{ id: 'j1', name: 'Order Hub demo follow-up' }], eventName: null, assignment: 'round robin' } })),
      http.get('/api/v1/forms/f1/embed', () => HttpResponse.json({ data: { published: true, scriptTag: '<script></script>', hostedUrl: 'https://x.test/forms/acme/order-hub/page' } })),
      http.get('/api/v1/forms/f1/submissions', () => HttpResponse.json({ data: [] })),
      http.get('/api/v1/records/marketingEvent', () => HttpResponse.json({ data: [] })),
    );
    renderApp(<FormBuilderPage id="f1" />, { msgs });
    expect(await screen.findByText('13 submissions · 13.0% of views · creates a lead and starts “Order Hub demo follow-up”')).toBeInTheDocument();
    expect(screen.getAllByText('→ Contact · mobile').length).toBeGreaterThan(0);
    expect(screen.getByText('Lead · owner by round robin')).toBeInTheDocument();
    expect(screen.getByText('We will confirm on WhatsApp.', { selector: 'span' })).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Send a code to verify the number' })).toBeDisabled();
  });
});

const ev = (over: Record<string, unknown>) => ({ id: 'e1', name: 'Lagos CX meetup', kind: 'in_person', status: 'open', startsAt: '2099-12-04T15:00:00Z', endsAt: '2099-12-04T18:00:00Z', place: 'The Zone, Gbagada', capacity: 200, registered: 142, confirmed: 118, attended: 0, newLeads: 0, reminders: 2, nextReminderAt: null, influencedMinor: '0', currencyCode: 'NGN', past: false, ...over });

describe('events', () => {
  it('shows upcoming events with seats and what past ones produced', async () => {
    server.use(
      noRefresh,
      http.get('/api/v1/marketing/events/overview', () => HttpResponse.json({ data: {
        upcoming: [ev({ nextReminderAt: '2099-12-01T10:00:00Z' }), ev({ id: 'e3', name: 'Kano breakfast', reminders: 0, registered: 18, confirmed: 18, capacity: 60 })],
        past: [ev({ id: 'e2', name: 'Accra roundtable', past: true, startsAt: '2026-11-12T11:00:00Z', registered: 48, attended: 31, newLeads: 9, influencedMinor: '1420000000' })],
      } })),
    );
    renderApp(<EventsPage />, { msgs });
    expect(await screen.findByText('Lagos CX meetup')).toBeInTheDocument();
    expect(screen.getByText('of 200 registered')).toBeInTheDocument();
    expect(screen.getByText('118 confirmed')).toBeInTheDocument();
    expect(screen.getByText('Invitations not sent yet')).toBeInTheDocument();
    expect(screen.getByText('Reminder sends 1 Dec')).toBeInTheDocument();
    expect(screen.getByText('65%')).toBeInTheDocument();
    expect(screen.getByText('₦14.2m')).toBeInTheDocument();
  });

  it('shows the event with attendees, reminders and registration sources', async () => {
    server.use(
      noRefresh,
      http.get('/api/v1/marketing/events/e1/detail', () => HttpResponse.json({ data: {
        event: { id: 'e1', name: 'Lagos CX meetup', kind: 'in_person', status: 'open', startsAt: '2099-12-04T15:00:00Z', endsAt: '2099-12-04T18:00:00Z', place: 'The Zone, Gbagada', capacity: 200, host: 'Ngozi Eze', closesAt: null },
        totals: { registered: 142, confirmed: 118, waitlist: 0, total: 142, pipelineMinor: '6140000000', pipelineAccounts: 23, currencyCode: 'NGN' },
        reminders: [{ id: 'r1', title: 'Confirmation with map pin', channel: 'whatsapp', audience: 'registered', trigger: 'on_registration', sendAt: null, sentCount: 142, readCount: 139, status: 'sent' }],
        sources: [{ label: 'Shared links', n: 29 }, { label: 'Added by sales reps', n: 8 }],
      } })),
      http.get('/api/v1/marketing/events/e1/attendees', () => HttpResponse.json({ data: [{ id: 'a1', personId: 'p1', name: 'Adaeze Okafor', jobTitle: 'Head of CX', company: 'Èkó Bottling', channel: 'whatsapp', status: 'confirmed', email: 'a@x.test', leadScore: 82, deal: { name: 'Hub', stage: 'PROPOSAL', amount: { amountMinor: '1800000000', currencyCode: 'NGN' } } }] })),
    );
    renderApp(<EventPage id="e1" />, { msgs });
    expect(await screen.findByText('Adaeze Okafor')).toBeInTheDocument();
    expect(screen.getByText('142 / 200')).toBeInTheDocument();
    expect(screen.getByText('58 seats left')).toBeInTheDocument();
    expect(screen.getByText('₦61.4m')).toBeInTheDocument();
    expect(screen.getByText('From 23 registrants’ accounts')).toBeInTheDocument();
    expect(screen.getByText('₦18.0m · Proposal')).toBeInTheDocument();
    expect(screen.getByText('On registration · 142 sent · 98% read')).toBeInTheDocument();
    expect(screen.getByText(/host Ngozi Eze/)).toBeInTheDocument();
    const sources = screen.getByRole('heading', { name: 'Where registrations came from' }).parentElement!;
    expect(within(sources).getByText('Shared links')).toBeInTheDocument();
    expect(within(sources).getByText(/78%/)).toBeInTheDocument();
  });
});
