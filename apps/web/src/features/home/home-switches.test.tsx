import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { server } from '@/test/msw';
import { renderApp } from '@/test/render';
import { currencyChoices, parseChoice, resetHomePrefsCache } from './home-prefs';
import { sumMoneyIn } from './today-model';
import { TodayPage } from './today-page';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/', useParams: () => ({ tenant: 'acme' }) };
});

const noRefresh = http.post('/api/v1/auth/refresh', () => new HttpResponse(null, { status: 401 }));
const empty = [
  http.get('/api/v1/tenant', () => HttpResponse.json({ data: {} })),
  http.get('/api/v1/tenant/object-access', () => HttpResponse.json({ data: {} })),
  http.get('/api/v1/wallboards', () => HttpResponse.json({ data: [] })),
  http.get('/api/v1/tasks/mine', () => HttpResponse.json({ data: [] })),
  http.get('/api/v1/inbox/conversations', () => HttpResponse.json({ data: [] })),
  http.post('/api/v1/records/:object/query', () => HttpResponse.json({ data: [], pageInfo: { endCursor: null, hasNextPage: false }, totalCount: 0 })),
];

const amounts = (closed: number, commit: number) => ({ CLOSED: closed, COMMIT: commit, BEST_CASE: commit, PIPELINE: commit });
const figures = (q: URLSearchParams, over: Record<string, unknown> = {}) => ({
  range: q.get('range'), currency: q.get('currency') ?? 'NGN', periodName: 'FY2026 Q4', windows: { closed: { from: '2026-11-23', to: '2026-11-29' }, open: { from: '2026-11-29', to: '2026-12-05' } },
  noRate: [], rates: {},
  ...(q.get('scope') === 'team'
    ? { team: { amounts: amounts(2_000_000_00, 3_000_000_00), quota: 10_000_000_00, leaderboard: [{ memberId: 'm1', name: 'Ada Eze', closed: 2_000_000_00, quota: 5_000_000_00 }], pipeline: { openCount: 3, openTotal: 1_000_000_00, stages: [{ stage: 'PROPOSAL', name: 'Proposal', count: 3, total: 1_000_000_00 }] } } }
    : { me: { memberId: 'm1', amounts: amounts(1_000_000_00, 1_500_000_00), quota: 4_000_000_00, attention: { count: 0, items: [] } } }),
  ...over,
});

afterEach(() => { localStorage.clear(); resetHomePrefsCache(); });

describe('Home period and currency switches', () => {
  it('drive the figures: each switch asks the API for that period and currency, and the choice is remembered', async () => {
    localStorage.setItem('kasuwa.today.layout', 'sales');
    const asked: string[] = [];
    server.use(
      noRefresh, ...empty,
      http.get('/api/v1/forecast/home', ({ request }) => {
        const q = new URL(request.url).searchParams;
        asked.push(`${q.get('scope')}:${q.get('range')}:${q.get('currency')}`);
        return HttpResponse.json({ data: figures(q) });
      }),
    );
    renderApp(<TodayPage />);
    const quota = await screen.findByRole('region', { name: 'Quota attainment' });
    await waitFor(() => expect(quota.textContent).toMatch(/₦1(\.0)?m/));
    expect(asked).toContain('me:7d:NGN');

    await userEvent.click(screen.getByRole('tab', { name: '30 days' }));
    await waitFor(() => expect(asked).toContain('me:30d:NGN'));
    await userEvent.click(screen.getByRole('tab', { name: /USD/ }));
    await waitFor(() => expect(asked).toContain('me:30d:USD'));
    await waitFor(() => expect(within(screen.getByRole('region', { name: 'Quota attainment' })).queryAllByText(/\$/).length).toBeGreaterThan(0));

    const key = Object.keys(localStorage).find((k) => k.startsWith('kasuwa.home.prefs.'));
    const stored = JSON.parse(localStorage.getItem(key ?? '') ?? '{}');
    expect(stored).toEqual({ range: '30d', currency: 'USD' });
  });

  it('shows the no-rate state instead of a figure when a currency cannot be converted', async () => {
    localStorage.setItem('kasuwa.today.layout', 'sales');
    server.use(
      noRefresh, ...empty,
      http.get('/api/v1/forecast/home', ({ request }) => HttpResponse.json({ data: figures(new URL(request.url).searchParams, { noRate: ['EUR'] }) })),
    );
    renderApp(<TodayPage />);
    const quota = await screen.findByRole('region', { name: 'Quota attainment' });
    await waitFor(() => expect(within(quota).getByTestId('no-rate').textContent).toContain('EUR'));
    expect(quota.textContent).not.toMatch(/Won/);
  });

  it('the manager Home reads the team figures for the quarter by default', async () => {
    localStorage.setItem('kasuwa.today.layout', 'manager');
    const asked: string[] = [];
    server.use(
      noRefresh, ...empty,
      http.get('/api/v1/forecast/home', ({ request }) => {
        const q = new URL(request.url).searchParams;
        asked.push(`${q.get('scope')}:${q.get('range')}`);
        return HttpResponse.json({ data: figures(q) });
      }),
    );
    renderApp(<TodayPage />);
    const board = await screen.findByRole('region', { name: 'Team leaderboard' });
    await waitFor(() => expect(board.textContent).toContain('Ada Eze'));
    expect(asked).toContain('team:quarter');
    expect(screen.getByRole('region', { name: 'Pipeline by stage' }).textContent).toContain('Proposal');
    expect((await screen.findByRole('region', { name: 'Forecast vs quota' })).textContent).toContain('FY2026 Q4');
  });
});

describe('home prefs helpers', () => {
  it('ignores bad stored values', () => {
    expect(parseChoice('{"range":"7d","currency":"USD"}')).toEqual({ range: '7d', currency: 'USD' });
    expect(parseChoice('{"range":"decade","currency":"dollars"}')).toEqual({ range: null, currency: null });
    expect(parseChoice('not json')).toEqual({ range: null, currency: null });
    expect(parseChoice(null)).toEqual({ range: null, currency: null });
  });
  it('offers the workspace currency and dollars (naira when already dollars)', () => {
    expect(currencyChoices('NGN')).toEqual(['NGN', 'USD']);
    expect(currencyChoices('USD')).toEqual(['USD', 'NGN']);
    // Then every other currency with a stored rate or open deals, once each, after the workspace one and USD.
    expect(currencyChoices('NGN', ['GBP', 'USD', 'EUR', 'NGN', 'GBP'])).toEqual(['NGN', 'USD', 'EUR', 'GBP']);
  });
  it('sums converted money and refuses a partial sum', () => {
    const rows = [{ amount: { amountMinor: '100', currencyCode: 'USD' } }, { amount: { amountMinor: '5000', currencyCode: 'NGN' } }];
    expect(sumMoneyIn(rows, 'NGN', { USD: 1500 })).toEqual({ amountMinor: '155000', currencyCode: 'NGN' });
    expect(sumMoneyIn(rows, 'NGN', {})).toBeNull();
  });
});
