import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { messages, renderApp } from '@/test/render';
import { server } from '@/test/msw';
import compliance from '../../../messages/en/compliance.json';
import privacy from '../../../messages/en/privacy.json';
import { DndTab } from './dnd-tab';
import { ConsentWidget } from './consent-widget';
import { DsarPage } from '../privacy/dsar-page';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/', useParams: () => ({}) };
});

const msgs = { ...messages, compliance, privacy };

// ---- catalog parity for the two namespaces this stream owns (fr and pcm must mirror en) ----
const DIR = join(__dirname, '../../../messages');
type Json = { [k: string]: string | Json };
const load = (loc: string, ns: string): Json => JSON.parse(readFileSync(join(DIR, loc, `${ns}.json`), 'utf8')) as Json;
const flat = (o: Json, p = ''): [string, string][] => Object.entries(o).flatMap(([k, v]) => (typeof v === 'object' ? flat(v, `${p}${k}.`) : [[`${p}${k}`, v] as [string, string]]));
const args = (s: string) => [...s.matchAll(/\{\s*([A-Za-z_]\w*)\s*[,}]/g)].map((m) => m[1]!).filter((a) => !['one', 'other', 'plural'].includes(a)).sort().join(',');

describe.each(['fr', 'pcm'])('%s catalogs (compliance, privacy, dataModel additions)', (loc) => {
  it.each(['compliance', 'privacy'])('%s has every English key with the same ICU arguments', (ns) => {
    const en = Object.fromEntries(flat(load('en', ns)));
    const tr = Object.fromEntries(flat(load(loc, ns)));
    expect(Object.keys(tr).sort()).toEqual(Object.keys(en).sort());
    for (const [k, v] of Object.entries(en)) {
      expect(args(tr[k]!), k).toBe(args(v));
      expect(tr[k]!.trim(), k).not.toBe('');
    }
  });
  it('dataModel carries the encryption keys', () => {
    const keys = flat(load(loc, 'dataModel')).map(([k]) => k);
    for (const k of ['encrypted', 'encryptedHint', 'encryptedConfirm', 'encryptedConfirmBody']) expect(keys).toContain(k);
  });
});

describe('DND tab', () => {
  it('adds pasted numbers and shows the result', async () => {
    let body: unknown;
    server.use(
      http.get('/api/v1/consent/dnd', () => HttpResponse.json({ data: [{ id: 'd1', e164: '+2348031234567', source: 'NCC', reason: null, createdAt: '2026-01-01T00:00:00Z' }], totalCount: 1 })),
      http.post('/api/v1/consent/dnd', async ({ request }) => { body = await request.json(); return HttpResponse.json({ data: { total: 2, added: 1, updated: 0, invalid: [{ line: 2, value: 'abc' }] } }); }),
    );
    renderApp(<DndTab />, { msgs });
    expect(await screen.findByText('+2348031234567')).toBeTruthy();
    await userEvent.type(screen.getByLabelText('Phone numbers'), '08055550101, abc');
    await userEvent.click(screen.getByRole('button', { name: 'Add to DND list' }));
    await waitFor(() => expect(body).toEqual({ numbers: ['08055550101', 'abc'], source: 'TENANT' }));
    expect(await screen.findByText('1 added, 0 refreshed, 1 not valid')).toBeTruthy();
  });
});

describe('consent widget', () => {
  it('shows standing and explains a denied contact check', async () => {
    server.use(
      http.get('/api/v1/consent/people/p1', () => HttpResponse.json({ data: {
        standing: [{ purpose: 'marketing', channel: 'EMAIL', status: 'WITHDRAWN', lawfulBasis: 'CONSENT', since: '2026-01-01T00:00:00Z', expiresAt: null }],
        ledger: [{ id: 'l1', purpose: 'marketing', channel: 'EMAIL', status: 'WITHDRAWN', source: 'web-form', textVersion: 'v1', ipAddress: '1.2.3.4', createdAt: '2026-01-01T00:00:00Z' }],
        preferences: { EMAIL: true, SMS: false, WHATSAPP: true, VOICE: true, PUSH: true },
      } })),
      http.post('/api/v1/consent/check', () => HttpResponse.json({ data: { allowed: false, reason: 'consent_withdrawn', message: 'x' } })),
    );
    renderApp(<ConsentWidget widget={{} as never} object="person" objectMeta={{} as never} recordId="p1" record={{} as never} />, { msgs });
    expect(await screen.findByText('marketing · EMAIL · Withdrawn')).toBeTruthy();
    expect(screen.getByText('web-form · v1 · 1.2.3.4')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Can I contact this person?' }));
    expect(await screen.findByText('The person withdrew consent.')).toBeTruthy();
  });
});

describe('consent panel: two bases', () => {
  it('shows permission to communicate and the lawful basis for processing separately', async () => {
    server.use(
      http.get('/api/v1/consent/people/p2', () => HttpResponse.json({ data: {
        standing: [{ purpose: 'marketing', channel: 'EMAIL', status: 'GRANTED', lawfulBasis: 'CONSENT', since: '2026-01-01T00:00:00Z', expiresAt: null, subjectType: 'lead' }],
        ledger: [{ id: 'l1', purpose: 'marketing', channel: 'EMAIL', status: 'GRANTED', source: 'form:f1', textVersion: 'n-1', ipAddress: null, createdAt: '2026-01-01T00:00:00Z', subjectType: 'lead' }],
        preferences: { EMAIL: true },
        processing: [{ id: 'b1', purpose: 'general', lawfulBasis: 'LEGITIMATE_INTEREST', noticeVersion: 'n-1', source: 'form:f1', recordedAt: '2026-01-01T00:00:00Z' }],
      } })),
    );
    renderApp(<ConsentWidget widget={{} as never} object="person" objectMeta={{} as never} recordId="p2" record={{} as never} />, { msgs });
    const comm = await screen.findByTestId('communicate-basis');
    const proc = screen.getByTestId('processing-basis');
    expect(within(comm).getByText('marketing · EMAIL · Granted')).toBeTruthy();
    expect(within(comm).queryByText('Legitimate interest')).toBeNull();
    expect(within(proc).getByText('Legitimate interest')).toBeTruthy();
    expect(within(proc).getByText('notice n-1')).toBeTruthy();
    expect(screen.getByText('on a lead')).toBeTruthy(); // the ledger row came from a lead form
  });

  it('shows a lead read-only: no grant buttons, no channel switches', async () => {
    server.use(http.get('/api/v1/consent/leads/ld1', () => HttpResponse.json({ data: { standing: [], ledger: [], processing: [] } })));
    renderApp(<ConsentWidget widget={{} as never} object="lead" objectMeta={{} as never} recordId="ld1" record={{} as never} />, { msgs });
    expect(await screen.findByText('No processing basis recorded yet.')).toBeTruthy();
    expect(screen.getByText('No consent recorded yet.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Record consent' })).toBeNull();
  });
});

describe('DSAR queue', () => {
  it('verifies identity before enabling fulfilment and shows the clock', async () => {
    let verified: unknown;
    server.use(
      http.get('/api/v1/privacy/dsar', () => HttpResponse.json({ data: [{
        id: 'r1', personId: 'p1', type: 'ACCESS', regime: 'NDPA', status: 'RECEIVED', identityStatus: 'PENDING', requesterName: 'Ada', requesterEmail: null,
        receivedAt: '2026-01-01T00:00:00Z', dueAt: '2026-01-31T00:00:00Z', completedAt: null, notes: null, certificateId: null, clock: 'overdue', result: null,
      }] })),
      http.post('/api/v1/privacy/dsar/r1/identity', async ({ request }) => { verified = await request.json(); return HttpResponse.json({ data: {} }); }),
    );
    renderApp(<DsarPage />, { msgs });
    expect(await screen.findByText('Ada')).toBeTruthy();
    expect(screen.getByText('Overdue')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Build data export' }) as HTMLButtonElement).disabled).toBe(true);
    await userEvent.click(screen.getByRole('button', { name: 'Mark identity verified' }));
    await waitFor(() => expect(verified).toEqual({ status: 'VERIFIED' }));
  });
});
