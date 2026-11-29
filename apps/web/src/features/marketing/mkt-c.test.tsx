import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import mktA from '../../../messages/en/mktA.json';
import mktC from '../../../messages/en/mktC.json';
import { setTenant } from '@/lib/api';
import { server } from '@/test/msw';
import { messages, renderApp } from '@/test/render';
import { AbTestPage, preview, type AbDetail } from './ab-test-page';
import { AbTestsPage, evenSplit } from './ab-tests-page';
import { AttributionCampaignPage } from './attribution-campaign-page';
import { AttributionPage, returnText, type Report } from './attribution-page';
import { periodArgs } from './mkt-c-ui';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/acme/marketing/ab-tests', useParams: () => ({ tenant: 'acme' }) };
});

const msgs = { ...messages, mktA, mktC };
const noRefresh = http.post('/api/v1/auth/refresh', () => new HttpResponse(null, { status: 401 }));
beforeEach(() => setTenant('acme'));

describe('catalogs', () => {
  const root = join(__dirname, '../../../messages');
  type Json = { [k: string]: string | Json };
  const load = (loc: string): Json => JSON.parse(readFileSync(join(root, loc, 'mktC.json'), 'utf8')) as Json;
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

  it('every static key used in the code exists in the English catalog', () => {
    const has = (key: string): boolean => key.split('.').reduce<unknown>((o, p) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[p] : undefined), mktC) !== undefined;
    const folder = join(__dirname);
    for (const f of readdirSync(folder).filter((x) => /^(ab-test|attribution|mkt-c)/.test(x) && x.endsWith('.tsx') && !x.endsWith('.test.tsx'))) {
      const src = readFileSync(join(folder, f), 'utf8');
      for (const decl of src.matchAll(/const (\w+) = useTranslations\('(mktC[^']*)'\)/g)) {
        const [, name, ns] = decl;
        const prefix = ns!.split('.').slice(1).join('.');
        for (const m of src.matchAll(new RegExp(`\\b${name}(?:\\.rich)?\\(\\s*(?:'([^']+)'|\`([^\`]+)\`)`, 'g'))) {
          const key = m[1] ?? m[2]!;
          const dyn = key.indexOf('${');
          const full = (k: string) => [prefix, k].filter(Boolean).join('.');
          if (dyn === -1) expect(has(full(key)), `${f}: missing key "${full(key)}"`).toBe(true);
          else expect(has(full(key.slice(0, dyn).replace(/\.$/, ''))), `${f}: dynamic key prefix "${full(key)}"`).toBe(true);
        }
      }
    }
  });
});

describe('helpers', () => {
  it('splits 100% evenly with the remainder going to the first versions', () => {
    expect(evenSplit(2)).toEqual([50, 50]);
    expect(evenSplit(3)).toEqual([34, 33, 33]);
    expect(evenSplit(3).reduce((a, b) => a + b, 0)).toBe(100);
  });

  it('writes a return as a multiple, or a dash when there is no cost', () => {
    expect(returnText(1_000, 0)).toBe('—');
    expect(returnText(2_500, 1_000)).toBe('2.5×');
    expect(returnText(196_000, 1_000)).toBe('196×');
    expect(returnText(107_955_000, 1_000)).toBe('107,955×');
  });

  it('fills merge fields in a message preview with a sample name', () => {
    expect(preview('Hi {{person.name.firstName}}, hello {{first_name}}')).toBe('Hi Amaka, hello Amaka');
    expect(preview('Dear {{account.name}}')).toBe('Dear …');
  });

  it('names the quarters q0 and q1 stand for', () => {
    expect(periodArgs('q0', new Date('2026-11-29T00:00:00Z'))).toEqual({ q: 4, year: 2026 });
    expect(periodArgs('q1', new Date('2026-11-29T00:00:00Z'))).toEqual({ q: 3, year: 2026 });
    expect(periodArgs('q1', new Date('2026-02-10T00:00:00Z'))).toEqual({ q: 4, year: 2025 });
  });
});

const verdictBase = { leaderId: 'b', runnerUpId: 'a', confidence: 0.97, upliftPts: 5.7, significant: true, thresholdPct: 95, leaderLabel: 'B', runnerUpLabel: 'A', confidencePct: 97, extraEvents: 135, extraRevenueMinor: '19000000' };
const detail = (over: Partial<AbDetail> = {}): AbDetail => ({
  legacy: false, id: 't1', name: 'Black Friday: price first vs story first', channel: 'whatsapp', variable: 'body', status: 'testing', segmentName: 'Lapsed data customers', testPercent: 20, metric: 'reply', measureHours: 4, confidenceThreshold: 95,
  autoSendAt: null, startedAt: '2026-11-27T10:00:00Z', endedAt: null, winnerSentAt: null, measureEndsAt: '2026-11-27T14:00:00Z', measureElapsed: true, winnerVariantId: null, phase: 'pick',
  counts: { tested: 592, sent: 592, waiting: 2368, skipped: 0, perVariant: { a: 296, b: 296 } },
  variants: [
    { id: 'a', label: 'A', name: 'Price first', body: 'Black Friday: 10GB for 3,500. Reply YES to buy.', sent: 296, read: 219, replied: 18, bought: 11, revenueMinor: '3850000', x: 18, rate: 0.061, low: 0.04, high: 0.09 },
    { id: 'b', label: 'B', name: 'Story first', body: 'Hi {{person.name.firstName}}, we noticed you have not topped up.', sent: 296, read: 234, replied: 35, bought: 24, revenueMinor: '8400000', x: 35, rate: 0.118, low: 0.086, high: 0.16 },
  ],
  verdict: verdictBase,
  series: [{ label: 'A', points: [{ at: '2026-11-27T10:00:00Z', rate: 0 }, { at: '2026-11-27T11:00:00Z', rate: 0.03 }, { at: '2026-11-27T12:00:00Z', rate: 0.061 }] }, { label: 'B', points: [{ at: '2026-11-27T10:00:00Z', rate: 0 }, { at: '2026-11-27T11:00:00Z', rate: 0.07 }, { at: '2026-11-27T12:00:00Z', rate: 0.118 }] }],
  cost: { unitMinor: 5.16, currencyCode: 'NGN', soFarMinor: '3524768', winnerSendMinor: '14099072' },
  draft: null, consent: true, ...over,
});

describe('A/B test list', () => {
  const overview = {
    tests: [
      { id: 't1', legacy: false, name: 'Black Friday: price first vs story first', channel: 'whatsapp', variable: 'body', metric: 'reply', status: 'testing', phase: 'pick', segmentName: 'Lapsed data customers', testPercent: 20, variants: [{ label: 'A', name: 'Price first', rate: 0.061, sent: 296 }, { label: 'B', name: 'Story first', rate: 0.118, sent: 296 }], confidencePct: 97, significant: true, leaderLabel: 'B', upliftPts: 5.7, winnerLabel: null, leaderName: 'Story first' },
      { id: 't3', legacy: false, name: 'Pidgin vs English nudge', channel: 'sms', variable: 'language', metric: 'reply', status: 'done', phase: 'done', segmentName: 'Lagos SMEs', testPercent: 50, variants: [{ label: 'A', name: 'English', rate: 0.082, sent: 400 }, { label: 'B', name: 'Pidgin', rate: 0.089, sent: 400 }], confidencePct: 61, significant: false, leaderLabel: 'B', upliftPts: 0.7, winnerLabel: null, leaderName: 'Pidgin' },
      { id: 'd1', legacy: false, name: 'Half-written test', channel: 'whatsapp', variable: 'body', metric: 'reply', status: 'draft', phase: 'draft', segmentName: 'Lagos SMEs', testPercent: 20, variants: [{ label: 'A', name: 'One', rate: 0, sent: 0 }, { label: 'B', name: 'Two', rate: 0, sent: 0 }], confidencePct: null, significant: false, leaderLabel: null, upliftPts: 0, winnerLabel: null, leaderName: null },
    ],
    totals: { running: 1, pickable: 1, avgUpliftPts: 5.8, extraReplies: 174, thisQuarter: 3, thisQuarterClear: 1 },
    learnings: [{ kind: 'winner', test: 'Black Friday: price first vs story first', channel: 'whatsapp', variable: 'body', winner: 'Story first', label: 'B' }, { kind: 'none', test: 'Pidgin vs English nudge', channel: 'sms', variable: 'language', winner: null, label: 'B' }],
  };

  it('shows the totals, a row per test and never calls a winner below the bar', async () => {
    server.use(noRefresh, http.get('/api/v1/marketing/ab-tests/overview', () => HttpResponse.json({ data: overview })));
    renderApp(<AbTestsPage />, { msgs });
    expect(await screen.findByText('Black Friday: price first vs story first')).toBeInTheDocument();
    expect(screen.getByText('+5.8 pts')).toBeInTheDocument();
    expect(screen.getByText('≈ 174')).toBeInTheDocument();
    expect(screen.getByText('1 had a clear winner')).toBeInTheDocument();
    expect(screen.getByText('Pick winner')).toBeInTheDocument();
    expect(screen.getByText('97% sure')).toBeInTheDocument();
    expect(screen.getByText('B wins · +5.7 pts')).toBeInTheDocument();
    expect(screen.getByText('61% sure')).toBeInTheDocument();
    expect(screen.getByText('No clear winner')).toBeInTheDocument();
    expect(screen.queryByText('B wins · +0.7 pts')).not.toBeInTheDocument();
    expect(screen.getByText('Not started')).toBeInTheDocument();
    expect(screen.getByText(/Story first won in “Black Friday/)).toBeInTheDocument();
    expect(screen.getByText(/“Pidgin vs English nudge” had no clear winner/)).toBeInTheDocument();
  });

  it('shows an honest empty state', async () => {
    server.use(noRefresh, http.get('/api/v1/marketing/ab-tests/overview', () => HttpResponse.json({ data: { tests: [], totals: { running: 0, pickable: 0, avgUpliftPts: null, extraReplies: 0, thisQuarter: 0, thisQuarterClear: 0 }, learnings: [] } })));
    renderApp(<AbTestsPage />, { msgs });
    expect(await screen.findByText(/No A\/B tests yet/)).toBeInTheDocument();
    expect(screen.getByText('Nothing to decide right now')).toBeInTheDocument();
    expect(screen.queryByText('What you’ve learnt:')).not.toBeInTheDocument();
  });

  it('opens the new-test sheet and saves a draft through the API', async () => {
    let body: Record<string, unknown> | undefined;
    server.use(
      noRefresh,
      http.get('/api/v1/marketing/ab-tests/overview', () => HttpResponse.json({ data: { ...overview, tests: [], learnings: [] } })),
      http.get('/api/v1/records/segment', () => HttpResponse.json({ data: [{ id: 'seg1', name: 'Lapsed data customers', objectType: 'person' }] })),
      http.post('/api/v1/marketing/ab-tests', async ({ request }) => { body = (await request.json()) as Record<string, unknown>; return HttpResponse.json({ data: { id: 'new1' } }, { status: 201 }); }),
    );
    renderApp(<AbTestsPage />, { msgs });
    await userEvent.click(await screen.findByRole('button', { name: 'New A/B test' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText('Name'), 'Promo test');
    await userEvent.click(within(dialog).getByRole('combobox', { name: 'Audience' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Lapsed data customers' }));
    const names = within(dialog).getAllByLabelText('Short name');
    const texts = within(dialog).getAllByLabelText('Message');
    await userEvent.type(names[0]!, 'Price first');
    await userEvent.type(texts[0]!, 'Price message');
    await userEvent.type(names[1]!, 'Story first');
    await userEvent.type(texts[1]!, 'Story message');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save draft' }));
    await waitFor(() => expect(body).toBeDefined());
    expect(body).toMatchObject({ name: 'Promo test', channel: 'whatsapp', segmentId: 'seg1', testPercent: 20, metric: 'reply', confidenceThreshold: 95 });
    expect((body!.variants as { name: string }[]).map((v) => v.name)).toEqual(['Price first', 'Story first']);
  });
});

describe('A/B test result', () => {
  it('shows the verdict, the sample message and sends the winner', async () => {
    let sent: Record<string, unknown> | undefined;
    server.use(
      noRefresh,
      http.get('/api/v1/marketing/ab-tests/t1', () => HttpResponse.json({ data: detail() })),
      http.post('/api/v1/marketing/ab-tests/t1/send-winner', async ({ request }) => { sent = (await request.json()) as Record<string, unknown>; return HttpResponse.json({ data: { released: 2368 } }, { status: 201 }); }),
    );
    renderApp(<AbTestPage id="t1" />, { msgs });
    expect(await screen.findByText('B gets 5.7 more replies per 100')).toBeInTheDocument();
    expect(screen.getByText('Winner ready')).toBeInTheDocument();
    expect(screen.getByText('Leading')).toBeInTheDocument();
    expect(screen.getByText(/Hi Amaka, we noticed/)).toBeInTheDocument();
    expect(screen.getByText(/135 extra replies and ₦190,000 more in sales/)).toBeInTheDocument();
    expect(screen.getAllByText('11.8%').length).toBeGreaterThan(0);
    expect(screen.getByText('Split 20% of the segment')).toBeInTheDocument();
    expect(screen.getByText('296 got A, 296 got B, picked at random')).toBeInTheDocument();
    expect(screen.getByText('The ranges overlap, so the gap could still shrink with more results.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Send B to the other 2,368/ }));
    await waitFor(() => expect(sent).toEqual({ variantId: 'b' }));
  });

  it('calls no winner and offers no one-click send when the result is below the bar', async () => {
    const weak = detail({ verdict: { ...verdictBase, confidence: 0.61, confidencePct: 61, significant: false, upliftPts: 0.7, extraEvents: null, extraRevenueMinor: null } });
    server.use(noRefresh, http.get('/api/v1/marketing/ab-tests/t1', () => HttpResponse.json({ data: weak })));
    renderApp(<AbTestPage id="t1" />, { msgs });
    expect(await screen.findByText('No clear winner yet')).toBeInTheDocument();
    expect(screen.getByText(/only 61% sure it isn’t chance, below your 95% bar/)).toBeInTheDocument();
    expect(screen.getByText('Needs a decision')).toBeInTheDocument();
    expect(screen.queryByText('Leading')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Send B to the other/ })).not.toBeInTheDocument();
  });

  it('starts a draft and explains who is left out', async () => {
    let started = false;
    const draft = detail({ status: 'draft', phase: 'draft', startedAt: null, measureEndsAt: null, measureElapsed: false, series: [], counts: { tested: 0, sent: 0, waiting: 0, skipped: 0, perVariant: {} }, variants: detail().variants.map((v) => ({ ...v, sent: 0, read: 0, replied: 0, bought: 0, revenueMinor: '0', x: 0, rate: 0 })), draft: { audience: 1180, excluded: { dnd: 12, opted_out: 4 } } });
    server.use(noRefresh, http.get('/api/v1/marketing/ab-tests/t1', () => HttpResponse.json({ data: draft })), http.post('/api/v1/marketing/ab-tests/t1/start', () => { started = true; return HttpResponse.json({ data: { status: 'testing' } }, { status: 201 }); }));
    renderApp(<AbTestPage id="t1" />, { msgs });
    expect(await screen.findByText('1,180 people can be messaged on this channel.')).toBeInTheDocument();
    expect(screen.getByText('12 left out: do not disturb')).toBeInTheDocument();
    expect(screen.getByText('4 left out: opted out')).toBeInTheDocument();
    expect(screen.queryByText('VERDICT')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Start test' }));
    await waitFor(() => expect(started).toBe(true));
  });
});

const credit = (first: number, last: number, linear: number, u: number) => ({ first, last, linear, u_shaped: u });
const report: Report = {
  period: { key: 'q0', from: '2026-10-01T00:00:00Z', to: '2027-01-01T00:00:00Z' }, currencyCode: 'NGN',
  totals: { wonMinor: 21_260_000_000, wonDeals: 41, touchedMinor: 17_830_000_000, touchedDeals: 35, untouchedMinor: 3_430_000_000, untouchedDeals: 6, spendMinor: 70_163_000, otherCurrencyDeals: 2, unpricedMessages: 0, foreignCosts: 0 },
  campaigns: [
    { key: 'broadcast:b1', kind: 'broadcast', refId: 'b1', name: 'Black Friday data bundles', channel: 'whatsapp', contacts: 2960, touches: 2960, dealsWon: 14, credit: credit(1_000_000_00, 4_000_000_00, 3_460_000_000, 2_000_000_00), costMinor: 17_623_800 },
    { key: 'event:e1', kind: 'event', refId: 'e1', name: 'Lagos CX breakfast, October', channel: 'events', contacts: 96, touches: 96, dealsWon: 9, credit: credit(1_420_000_000, 2_150_000_000, 3_800_000_000, 2_960_000_000), costMinor: 42_000_000 },
    { key: 'form:f1', kind: 'form', refId: 'f1', name: 'Order Hub demo request', channel: 'forms', contacts: 1840, touches: 1840, dealsWon: 11, credit: credit(0, 0, 4_480_000_000, 0), costMinor: 0 },
  ],
  channels: [
    { channel: 'events', credit: credit(1, 1, 6_420_000_000, 1), deals: 9, contacts: 96, touches: 96, costMinor: 42_000_000, opps: credit(0, 0, 9.7, 0), pipeline: credit(0, 0, 1_880_000_000, 0) },
    { channel: 'whatsapp', credit: credit(1, 1, 4_920_000_000, 1), deals: 14, contacts: 2960, touches: 2960, costMinor: 17_623_800, opps: credit(0, 0, 42.2, 0), pipeline: credit(0, 0, 3_860_000_000, 0) },
  ],
  typicalPath: ['forms', 'whatsapp', 'events'], eventEffect: { daysFaster: 11, sizeRatio: 1.6 },
  modelShare: { channel: 'whatsapp', first: 0.48, last: 0.61, linear: 0.52, u_shaped: 0.55 },
};

describe('Attribution', () => {
  it('shows the totals, the warning for deals nothing touched, and re-credits when the model changes', async () => {
    server.use(noRefresh, http.get('/api/v1/marketing/attribution/overview', () => HttpResponse.json({ data: report })));
    renderApp(<AttributionPage />, { msgs });
    expect(await screen.findByText('Black Friday data bundles')).toBeInTheDocument();
    expect(screen.getByText('₦212.6m')).toBeInTheDocument();
    expect(screen.getByText('84% · 35 of 41 deals')).toBeInTheDocument();
    expect(screen.getByText('254×')).toBeInTheDocument();
    expect(screen.getByText('6 won deals worth ₦34.3m have no campaign touches.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Review 6 deals' })).toBeInTheDocument();
    expect(screen.getByText('By campaign · linear credit')).toBeInTheDocument();
    expect(screen.getByText('₦34.6m')).toBeInTheDocument();
    expect(screen.getByText('Each touch on a won deal gets an equal share')).toBeInTheDocument();
    expect(screen.getAllByText('Form').length).toBeGreaterThan(0);
    expect(screen.getByText('Deals with an event touch close 11 days faster and are 1.6× larger on average.')).toBeInTheDocument();
    expect(screen.getByText('2 won deals in another currency are left out.')).toBeInTheDocument();
    // A form with no recorded cost has no return.
    const formRow = screen.getByText('Order Hub demo request').closest('[role="row"]')!;
    expect(within(formRow as HTMLElement).getByText('—')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: 'First touch' }));
    expect(await screen.findByText('By campaign · first-touch credit')).toBeInTheDocument();
    expect(screen.getByText('₦1.0m')).toBeInTheDocument();
    expect(screen.queryByText('₦34.6m')).not.toBeInTheDocument();
  });

  it('shows the channel and campaign detail with totals and the model comparison', async () => {
    server.use(noRefresh, http.get('/api/v1/marketing/attribution/overview', () => HttpResponse.json({ data: report })));
    renderApp(<AttributionPage />, { msgs });
    await userEvent.click(await screen.findByRole('button', { name: /Channel detail/ }));
    expect(await screen.findByText('By channel and campaign')).toBeInTheDocument();
    expect(screen.getByText('All channels')).toBeInTheDocument();
    expect(screen.getByText('WhatsApp’s share of won')).toBeInTheDocument();
    expect(screen.getByText('52%')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Back to summary' }));
    expect(await screen.findByText('By campaign · linear credit')).toBeInTheDocument();
  });

  it('shows an honest empty state and no warning when there are no won deals', async () => {
    server.use(noRefresh, http.get('/api/v1/marketing/attribution/overview', () => HttpResponse.json({ data: { ...report, totals: { ...report.totals, wonMinor: 0, wonDeals: 0, touchedMinor: 0, touchedDeals: 0, untouchedMinor: 0, untouchedDeals: 0, spendMinor: 0, otherCurrencyDeals: 0 }, campaigns: [], channels: [], typicalPath: [], eventEffect: null, modelShare: null } })));
    renderApp(<AttributionPage />, { msgs });
    expect(await screen.findByText(/No campaign has credit in this period yet/)).toBeInTheDocument();
    expect(screen.getByText('Record costs to see the return')).toBeInTheDocument();
    expect(screen.queryByText(/have no campaign touches/)).not.toBeInTheDocument();
  });
});

describe('Campaign influence', () => {
  const camp = {
    key: 'event:e1', kind: 'event', refId: 'e1', name: 'Lagos CX breakfast, October', channel: 'events', firstTouchAt: '2026-10-15T09:00:00Z', currencyCode: 'NGN', period: { key: 'q0' },
    contacts: 96, touches: 96, costMinor: 42_000_000, dealsTouched: 9, credit: credit(1_420_000_000, 2_150_000_000, 3_800_000_000, 2_960_000_000), started: 2, closed: 3, middle: 7,
    deals: [
      { id: 'd1', name: 'Èkó Bottling · CX seats', contact: 'Adaeze Okafor', valueMinor: '1800000000', wonAt: '2026-11-18T10:00:00Z', position: 'middle', credit: credit(0, 0, 360_000_000, 0), path: [{ label: 'forms', mine: false }, { label: 'whatsapp', mine: false }, { label: 'Lagos CX breakfast, October', mine: true }] },
    ],
  };

  it('shows the credit under each model, why the gap matters and the path of each deal', async () => {
    server.use(noRefresh, http.get('/api/v1/marketing/attribution/campaigns/:key', () => HttpResponse.json({ data: camp })));
    renderApp(<AttributionCampaignPage keyParam="event%3Ae1" />, { msgs });
    expect(await screen.findByRole('heading', { name: 'Lagos CX breakfast, October' })).toBeInTheDocument();
    expect(screen.getByText('Started 2 of the 9 deals')).toBeInTheDocument();
    expect(screen.getByText('Last thing before 3 closes')).toBeInTheDocument();
    expect(screen.getByText(/It sits in the middle of 7 of 9 paths/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open event' })).toHaveAttribute('href', '/acme/marketing/events/e1');
    expect(screen.getByText('Èkó Bottling · CX seats')).toBeInTheDocument();
    expect(screen.getByText('Form')).toBeInTheDocument();
    expect(screen.getByText('1 of 9 shown')).toBeInTheDocument();
    expect(screen.getByText('₦3.6m')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /FIRST TOUCH/i }));
    expect(screen.queryByText('₦3.6m')).not.toBeInTheDocument();
  });
});
