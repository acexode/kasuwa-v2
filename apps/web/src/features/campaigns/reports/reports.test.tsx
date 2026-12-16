import { screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import campaignReports from '../../../../messages/en/campaignReports.json';
import { server } from '@/test/msw';
import { messages, renderApp } from '@/test/render';
import { ComparePage, ContactHistoryPage } from './reports-index';
import { ReportBody } from './report-page';
import type { Metrics, Overview } from './reports-api';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/', useParams: () => ({ tenant: 'acme' }) };
});

const msgs = { ...messages, campaignReports };
const noRefresh = http.post('/api/v1/auth/refresh', () => new HttpResponse(null, { status: 401 }));
const metric = (id: string, name: string, over: Partial<Metrics['rates']> = {}): Metrics => ({
  campaignId: id, name, subject: name, status: 'sent', sentAt: null, recipients: 10, sent: 10, delivered: 10, bounced: 0, complained: 0, unsubscribed: 0, suppressed: 0, humanOpens: 5, appleMailOpens: 1, botOpens: 2, uniqueClickers: 2, scannerClicks: 1,
  rates: { deliveredPct: 100, openPct: 50, openPctExcludingApple: 40, clickPct: 20, clickToOpenPct: 40, bouncePct: 0, unsubscribePct: 0, complaintPct: 0, ...over },
});
const overview: Overview = {
  metrics: metric('c1', 'Launch'),
  links: { links: [{ position: 1, url: 'https://ex.com/a', clicks: 3, uniqueClickers: 2, clickRatePct: 20, shareOfClickersPct: 100 }, { position: 2, url: 'https://ex.com/b', clicks: 0, uniqueClickers: 0, clickRatePct: 0, shareOfClickersPct: 0 }], annotatedHtml: '<p>hi</p>', filtered: { botClicks: 0, scannerClicks: 1 }, delivered: 10, uniqueClickers: 2 },
  geography: { countries: [{ country: 'NG', opens: 4, clickers: 2 }], cities: [{ country: 'NG', city: 'Lagos', opens: 3 }], unknownLocation: 0, excludedProxyOpens: 1, locationAvailable: true, notes: ['Location comes from the edge.'] },
  devices: { totalOpens: 5, deviceTypes: [{ key: 'mobile', count: 3 }], operatingSystems: [{ key: 'iOS', count: 3 }], emailClients: [{ key: 'Apple Mail', count: 3 }] },
  reasons: { bounced: 1, unsubscribed: 0, complained: 0, bounceReasons: [{ reason: 'Mailbox does not exist', count: 1 }], unsubscribeReasons: [], complaintReasons: [], notes: ['Reasons appear when recorded.'] },
  notes: ['Open counts are estimates.'],
};

describe('campaign report body', () => {
  it('shows the honest-opens note, link table with unclicked links, geography, devices and reasons', () => {
    renderApp(<ReportBody o={overview} />, { msgs });
    expect(screen.getByText('Read opens with care')).toBeInTheDocument();
    expect(screen.getByText('Open counts are estimates.')).toBeInTheDocument();
    expect(screen.getByText('https://ex.com/b')).toBeInTheDocument(); // unclicked link still listed
    expect(screen.getByText('NG')).toBeInTheDocument();
    expect(screen.getByText('Lagos, NG')).toBeInTheDocument();
    expect(screen.getByText('Apple Mail')).toBeInTheDocument();
    expect(screen.getByText('Mailbox does not exist')).toBeInTheDocument();
    expect(screen.getByText(/1 opens through Apple, Gmail or Yahoo proxies are left out/)).toBeInTheDocument();
    expect(screen.getByTitle('Click map')).toHaveAttribute('sandbox', '');
  });
  it('says location is unavailable instead of drawing an empty map', () => {
    renderApp(<ReportBody o={{ ...overview, geography: { ...overview.geography, countries: [], cities: [], locationAvailable: false } }} />, { msgs });
    expect(screen.getByText(/No location data was recorded/)).toBeInTheDocument();
  });
});

describe('compare and contact history', () => {
  it('marks the best campaign per rate', async () => {
    (await import('@/test/navigation-mock')).search.set('ids', 'c1,c2');
    server.use(noRefresh, http.get('/api/v1/campaign-reports/compare', () => HttpResponse.json({ data: { campaigns: [metric('c1', 'Alpha'), metric('c2', 'Beta', { clickPct: 30 })], best: { clickPct: 'c2' }, notes: ['n'] } })));
    renderApp(<ComparePage />, { msgs });
    await waitFor(() => expect(screen.getByText('Alpha')).toBeInTheDocument());
    expect(screen.getByText('30% (best)')).toBeInTheDocument();
  });
  it('looks up a contact and shows suppression and events', async () => {
    server.use(noRefresh, http.get('/api/v1/campaign-reports/contact', () => HttpResponse.json({ data: {
      email: 'ada@x.com', personId: null, summary: { sent: 2, opened: 1, clicked: 1, unsubscribed: 0, openedLast90Days: 1, clickedLast90Days: 1, lastEngagedAt: null },
      suppression: { reason: 'unsubscribe', since: '2026-01-01', source: 'zoho-import' },
      campaigns: [{ campaignId: 'c1', name: 'Launch', subject: 'Hi', status: 'delivered', sentAt: '2026-12-01T10:00:00Z', events: [{ kind: 'click', at: '2026-12-01T11:00:00Z', url: 'https://ex.com/a', bot: false, country: 'NG', device: 'mobile' }] }],
    } })));
    const { user } = await import('@testing-library/user-event').then((m) => ({ user: m.default.setup() }));
    renderApp(<ContactHistoryPage />, { msgs });
    await user.type(screen.getByLabelText('Email address'), 'ada@x.com');
    await user.click(screen.getByRole('button', { name: 'Look up' }));
    await waitFor(() => expect(screen.getByText('This address is suppressed (unsubscribe)')).toBeInTheDocument());
    expect(screen.getByText(/Clicked: https:\/\/ex.com\/a/)).toBeInTheDocument();
  });
});
