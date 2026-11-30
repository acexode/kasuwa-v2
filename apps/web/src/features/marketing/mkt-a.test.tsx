import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { screen, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import mktA from '../../../messages/en/mktA.json';
import { setTenant } from '@/lib/api';
import { server } from '@/test/msw';
import { messages, renderApp } from '@/test/render';
import { buildRules, coerce, emptyBuilder, parseRules, rowDone, type BuilderState } from '../segments/rules';
import { SegmentsPage } from '../segments/segments-page';
import { plainWords } from '../segments/segment-builder-page';
import { renderPreview } from './broadcast-composer-page';
import { BroadcastsPage } from './broadcasts-page';
import { JOURNEY_TEMPLATES, templateDefinition } from './journey-templates';
import { JourneysPage } from './journeys-page';
import { MarketingNav } from './marketing-nav';
import { validateJourney } from '@kasuwa/shared';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/acme/marketing/segments', useParams: () => ({ tenant: 'acme' }) };
});

const msgs = { ...messages, mktA };
const noRefresh = http.post('/api/v1/auth/refresh', () => new HttpResponse(null, { status: 401 }));

describe('segment groups', () => {
  const two: BuilderState = {
    channel: 'whatsapp',
    groups: [
      { rows: [{ kind: 'contact', field: 'jobTitle', op: 'contains', value: 'Chief' }, { kind: 'contact', field: 'city', op: 'in', value: 'Lagos, Kano' }, { kind: 'contact', field: '', op: 'eq', value: 'x' }] },
      { rows: [{ kind: 'related', object: 'company', field: 'name', op: 'contains', value: 'Haulage' }, { kind: 'engagement', event: 'email_opened', mode: 'lacks', withinDays: 60 }] },
    ],
  };

  it('writes one rule group per box, skips unfinished rows and links related objects by their relation field', () => {
    const rules = buildRules(two);
    expect(rules.groups).toHaveLength(2);
    expect(rules.groups[0]!.filter).toEqual({ and: [{ jobTitle: { contains: 'Chief' } }, { city: { in: ['Lagos', 'Kano'] } }] });
    expect(rules.groups[1]!.related).toEqual([{ object: 'company', direction: 'forward', via: 'companyId', match: 'any', filter: { name: { contains: 'Haulage' } } }]);
    expect(rules.groups[1]!.activity).toEqual([{ kind: 'email_opened', withinDays: 60, mode: 'lacks', min: 1 }]);
    expect(rules.channel).toBe('whatsapp');
  });

  it('drops groups with nothing finished in them', () => {
    expect(buildRules(emptyBuilder()).groups).toEqual([]);
    expect(rowDone({ kind: 'contact', field: 'city', op: 'eq', value: '' })).toBe(false);
    expect(rowDone({ kind: 'contact', field: 'city', op: 'isEmpty', value: '' })).toBe(true);
  });

  it('reads back what it wrote, and the older single-group shape, and declines what it cannot show', () => {
    expect(parseRules(buildRules(two))).toMatchObject({ channel: 'whatsapp', groups: [{ rows: [{ field: 'jobTitle' }, { field: 'city', value: 'Lagos, Kano' }] }, { rows: [{ kind: 'related', object: 'company' }, { kind: 'engagement', mode: 'lacks' }] }] });
    expect(parseRules({ filter: { city: { eq: 'Lagos' } }, channel: 'sms' })).toMatchObject({ channel: 'sms', groups: [{ rows: [{ field: 'city' }] }] });
    expect(parseRules({ filter: { or: [{ city: { eq: 'a' } }] } })).toBeNull();
  });

  it('turns typed numbers and booleans into real values', () => {
    expect(coerce('42')).toBe(42);
    expect(coerce('true')).toBe(true);
    expect(coerce('Lagos 2')).toBe('Lagos 2');
  });

  it('says the rules in plain words', () => {
    const t = (key: string, v?: Record<string, string | number>) => {
      const parts = key.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown>)[k], mktA.builder) as string;
      return parts.replace(/\{(\w+)\}/g, (_m, k: string) => String(v?.[k] ?? ''));
    };
    const label = (_o: string, f: string) => ({ jobTitle: 'Job title', city: 'City', name: 'Name' })[f] ?? f;
    expect(plainWords(two, label, t)).toBe('job title contains Chief and city is any of Lagos, Kano, or account name contains Haulage and didn’t open an email in the last 60 days');
  });
});

describe('message preview', () => {
  it('fills merge fields the way the sender does, with the fallback after the bar', () => {
    expect(renderPreview('Hi {{person.name.firstName|there}}, from {{person.city}}', { first: 'Ada', city: 'Lagos' })).toBe('Hi Ada, from Lagos');
    expect(renderPreview('Hi {{person.name.firstName|there}}', { first: '' })).toBe('Hi there');
    expect(renderPreview('Hi {{person.name.lastName}}.', null)).toBe('Hi .');
  });
});

describe('journey templates', () => {
  it.each(JOURNEY_TEMPLATES.map((t) => [t.key, t] as const))('%s is a valid journey', (_k, tpl) => {
    expect(validateJourney(templateDefinition(tpl))).toEqual([]);
  });
});

describe('catalogs', () => {
  const root = join(__dirname, '../../../messages');
  type Json = { [k: string]: string | Json };
  const load = (loc: string): Json => JSON.parse(readFileSync(join(root, loc, 'mktA.json'), 'utf8')) as Json;
  const flat = (o: Json, p = ''): [string, string][] => Object.entries(o).flatMap(([k, v]) => (typeof v === 'object' ? flat(v, `${p}${k}.`) : [[`${p}${k}`, v] as [string, string]]));
  const args = (s: string) => [...s.matchAll(/\{\s*([A-Za-z_]\w*)\s*[,}]/g)].map((m) => m[1]!).filter((a) => !['one', 'other', 'plural'].includes(a)).sort().join(',');

  it.each(['fr', 'pcm'])('%s has every English key with the same ICU arguments, none empty', (loc) => {
    const en = Object.fromEntries(flat(load('en')));
    const tr = Object.fromEntries(flat(load(loc)));
    expect(Object.keys(tr).sort()).toEqual(Object.keys(en).sort());
    for (const [k, v] of Object.entries(en)) {
      expect(args(tr[k]!), `${loc}/${k}`).toBe(args(v));
      expect(tr[k]!.trim() === '' && v.trim() !== '', `${loc}/${k}`).toBe(false);
    }
  });

  it('every translation key used in the marketing screens exists in the English catalog', () => {
    const en = load('en');
    const has = (key: string): boolean => key.split('.').reduce<unknown>((o, p) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[p] : undefined), en) !== undefined;
    const files = ['marketing', 'segments'].flatMap((d) => readdirSync(join(__dirname, '..', d)).filter((x) => x.endsWith('.tsx') && !x.endsWith('.test.tsx')).map((x) => join(__dirname, '..', d, x)));
    let checked = 0;
    for (const file of files) {
      const src = readFileSync(file, 'utf8');
      // Each component names the part of the catalog it reads, e.g. useTranslations('mktA.journey').
      const spaces = [...src.matchAll(/useTranslations\('(mktA(?:\.[\w.]+)?)'\)/g)].map((m) => m[1]!);
      if (!spaces.length) continue;
      const bare = spaces.filter((s) => s !== 'mktA');
      for (const m of src.matchAll(/\bt\(\s*(?:'([^']+)'|`([^`]+)`)/g)) {
        const key = m[1] ?? m[2]!;
        const stem = key.indexOf('${') === -1 ? key : key.slice(0, key.indexOf('${')).replace(/\.$/, '');
        const ok = bare.some((ns) => has(`${ns.replace(/^mktA\./, '')}.${stem}`)) || has(stem);
        expect(ok, `${file.split(/[\\/]/).pop()} uses a key missing from every namespace it opens: "${key}"`).toBe(true);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(200);
  });
});

describe('pages', () => {
  beforeEach(() => setTenant('acme'));

  it('the marketing strip links the family and marks the current page', () => {
    renderApp(<MarketingNav current="journeys" />, { msgs });
    expect(screen.getByRole('link', { name: 'Journeys' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Broadcasts' })).toHaveAttribute('href', '/acme/marketing/broadcasts');
  });

  it('the segments list shows real reach per channel and flags a segment that cannot be messaged', async () => {
    server.use(
      noRefresh,
      http.get('/api/v1/marketing/status', () => HttpResponse.json({ data: { consentConfigured: true, channelsConfigured: true } })),
      http.get('/api/v1/segments/overview', () => HttpResponse.json({ data: {
        totals: { contacts: 30, unique: 25, whatsapp: 10, sms: 20, email: 22, attention: 1 },
        segments: [
          { id: 's1', name: 'Lagos retailers', description: 'City is Lagos', objectType: 'person', mode: 'live', rules: {}, members: 20, contactable: 10, reach: { whatsapp: 10, sms: 15, email: 18 }, lastMaterialisedAt: new Date().toISOString(), updatedAt: new Date().toISOString(), owner: 'Ada', usedIn: { journeys: 1, broadcasts: 1, broadcastDrafts: 0 }, blockedChannels: [] },
          { id: 's2', name: 'Kano leads', description: null, objectType: 'person', mode: 'static', rules: {}, members: 10, contactable: 0, reach: { whatsapp: 0, sms: 5, email: 4 }, lastMaterialisedAt: null, updatedAt: new Date().toISOString(), owner: 'Ada', usedIn: { journeys: 0, broadcasts: 0, broadcastDrafts: 1 }, blockedChannels: ['whatsapp'] },
        ],
      } })),
    );
    renderApp(<SegmentsPage />, { msgs });
    expect(await screen.findByText('Lagos retailers')).toBeInTheDocument();
    expect(screen.getByText('1 journey · 1 broadcast')).toBeInTheDocument();
    expect(screen.getByText('1 broadcast (draft)')).toBeInTheDocument();
    expect(screen.getAllByText('No WhatsApp opt-ins recorded')).toHaveLength(1);
    expect(screen.getByText('Kano leads has no WhatsApp opt-ins.')).toBeInTheDocument();
    expect(screen.getByText('Static')).toBeInTheDocument();
    const [first] = screen.getAllByTitle('Reachable on WhatsApp');
    expect(within(first!).getByText('10')).toBeInTheDocument();
  });

  it('the journeys list shows who is in each journey and why people are stuck', async () => {
    server.use(
      noRefresh,
      http.get('/api/v1/marketing/journeys/overview', () => HttpResponse.json({ data: {
        totals: { inJourney: 18, activeJourneys: 2, goalReachedThisMonth: 3, enrolledThisMonth: 30, messagesSent: 40, failedSends: 1, stuck: 12, stuckTopReason: 'no_consent' },
        journeys: [{ id: 'j1', name: 'Order Hub follow-up', status: 'active', steps: ['send_whatsapp', 'wait', 'branch'], entry: { kind: 'segment' }, entryName: 'Hot leads', goal: { kind: 'engagement', event: 'form_submitted' }, active: 18, enrolled: 30, goalReached: 3, conversion: 10, updatedAt: new Date().toISOString() }],
      } })),
    );
    renderApp(<JourneysPage />, { msgs });
    expect(await screen.findByText('Order Hub follow-up')).toBeInTheDocument();
    expect(screen.getByText('Starts when: Joins Hot leads')).toBeInTheDocument();
    expect(screen.getByText('No consent on record')).toBeInTheDocument();
    expect(screen.getByText('10%')).toBeInTheDocument();
  });

  it('the broadcasts list leaves delivery figures empty until a message has gone out and says what it costs', async () => {
    server.use(
      noRefresh,
      http.get('/api/v1/marketing/status', () => HttpResponse.json({ data: { consentConfigured: true, channelsConfigured: true } })),
      http.get('/api/v1/marketing/broadcasts/overview', () => HttpResponse.json({ data: {
        totals: { bestReadHour: 11, timeZone: 'Africa/Lagos', sent: 42, broadcasts: 1, delivered: 95.2, deliveredWhatsapp: 95.2, deliveredSms: null, read: 75, readWhatsapp: 75, spendMinor: '17623840', currencyCode: 'NGN' },
        broadcasts: [
          { id: 'b1', name: 'Black Friday', channel: 'whatsapp', status: 'sent', segmentId: 's1', segmentName: 'Lagos retailers', scheduledAt: new Date().toISOString(), completedAt: null, createdAt: new Date().toISOString(), recipients: 42, sent: 42, skipped: 0, failed: 0, delivered: 40, read: 30, replied: 4, costMinor: '17623840', currencyCode: 'NGN' },
          { id: 'b2', name: 'December prices', channel: 'sms', status: 'draft', segmentId: 's1', segmentName: 'Lagos retailers', scheduledAt: null, completedAt: null, createdAt: new Date().toISOString(), recipients: 0, sent: 0, skipped: 0, failed: 0, delivered: 0, read: 0, replied: 0, costMinor: null, currencyCode: 'NGN' },
        ],
      } })),
    );
    renderApp(<BroadcastsPage />, { msgs });
    expect(await screen.findByText('Black Friday')).toBeInTheDocument();
    expect(screen.getByText('95.2%', { selector: 'span.text-right' })).toBeInTheDocument();
    expect(screen.getByText('Not scheduled')).toBeInTheDocument();
    expect(screen.getByText(/read most around 11:00–12:00 WAT/)).toBeInTheDocument();
  });
});
