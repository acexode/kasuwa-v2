import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import callCentre from '../../../messages/en/callCentre.json';
import gamification from '../../../messages/en/gamification.json';
import { server } from '@/test/msw';
import { messages, renderApp } from '@/test/render';
import { CallCentreLeaderboardPage, type Board } from './call-centre-leaderboard-page';
import { CallCentreTvPage } from './call-centre-tv-page';
import { SalesTvPage } from './sales-tv-page';
import type { SalesBoard } from './sales-board-view';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/acme/revenue/gamification', useParams: () => ({ tenant: 'acme' }) };
});

const msgs = { ...messages, callCentre, gamification };
const noRefresh = http.post('/api/v1/auth/refresh', () => new HttpResponse(null, { status: 401 }));

const person = (rank: number, name: string, over: Record<string, unknown> = {}) => ({ rank, rankChange: null, memberId: `m${rank}`, name, team: 'Billing', calls: 300 + rank, ahtSeconds: 360, qa: 90 - rank, csat: 4.4, adherence: null, overall: 95 - rank, badges: [], ...over });
const ccBoard = (): Board => ({
  period: 'month', from: '2026-10-31T23:00:00Z', to: '2026-11-29T10:00:00Z', agentCount: 24, weights: { qa: 40, csat: 30, calls: 20, adherence: 10 }, callsPerDay: 20, coverage: { adherence: 'unavailable' },
  supervisor: false, teams: [], viewerMemberId: null, shown: 5, recentBadges: [{ memberId: 'm2', name: 'Chidinma Okeke', badge: 'Closer', awardedAt: '2026-11-28T10:00:00Z' }],
  rows: [person(1, 'Ngozi Eze', { badges: [{ name: 'Closer', icon: null }] }), person(2, 'Chidinma Okeke'), person(3, 'Kwame Owusu'), person(4, 'Bisi Akande', { rankChange: -2 }), person(5, 'Zainab Bello', { rankChange: 3 })],
  improved: [{ memberId: 'm9', name: 'Seun Adeyemi', rankChange: 4, move: { metric: 'qa', from: 68, to: 81, change: 13 }, afterCoaching: false }], support: [],
  team: { callsTopTen: 3815, csat: { avg: 4.2, responses: 1284 }, serviceLevel: { pct: 81, targetPct: 80, targetSeconds: 20 } },
});
const salesBoard = (): SalesBoard => ({
  period: 'month', from: '2026-10-31T23:00:00Z', to: '2026-11-29T10:00:00Z', agentCount: 4, viewerMemberId: 'm1',
  rows: [1, 2, 3, 4].map((n) => ({ rank: n, rankChange: n === 2 ? 1 : null, memberId: `m${n}`, name: ['Ada Obi', 'Tunde Bello', 'Ife Ade', 'Musa Dan'][n - 1]!, team: null, wonAmount: (5 - n) * 100_000_000, wonCount: 6 - n, pipeline: 40_000_000, quotaPct: 120 - n * 20, badges: n === 1 ? [{ name: 'Closer', icon: null }] : [] })),
  team: { wonAmount: 1_000_000_000, wonCount: 14, quotaPct: 88 }, improved: [{ memberId: 'm2', name: 'Tunde Bello', rankChange: 1, wonAmount: 300_000_000 }],
  recentBadges: [{ memberId: 'm1', name: 'Ada Obi', badge: 'Closer', awardedAt: '2026-11-28T10:00:00Z' }],
});
const me = { progress: [{ id: 't1', metric: 'won_amount', targetValue: 500_000_000, value: 400_000_000, pct: 80 }], badges: [] };

describe('one Leaderboard', () => {
  it('shows badge chips and the recent badges and targets cards in the call centre view', async () => {
    server.use(noRefresh, http.get('/api/v1/call-centre/leaderboard', () => HttpResponse.json({ data: ccBoard() })), http.get('/api/v1/gamification/me', () => HttpResponse.json({ data: me })));
    renderApp(<CallCentreLeaderboardPage />, { msgs });
    expect(await screen.findByText('Recent badges')).toBeInTheDocument();
    expect(screen.getByText('Targets')).toBeInTheDocument();
    expect(screen.getAllByTitle('Closer').length).toBe(1); // the chip on the first agent's row
    expect(await screen.findByRole('progressbar', { name: 'Revenue won' })).toHaveAttribute('aria-valuenow', '80');
  });

  it('switches to the Sales view with the same table, quota bars, targets and badges', async () => {
    const seen: string[] = [];
    server.use(
      noRefresh,
      http.get('/api/v1/call-centre/leaderboard', () => HttpResponse.json({ data: ccBoard() })),
      http.get('/api/v1/gamification/sales-board', ({ request }) => { seen.push(request.url); return HttpResponse.json({ data: salesBoard() }); }),
      http.get('/api/v1/gamification/me', () => HttpResponse.json({ data: me })),
    );
    renderApp(<CallCentreLeaderboardPage />, { msgs });
    await screen.findByText('Most improved');
    await userEvent.click(screen.getByRole('tab', { name: 'Sales' }));
    expect(await screen.findByText('Ranked by value won')).toBeInTheDocument();
    expect(screen.getByText('November · 4 sellers · ranked by value won')).toBeInTheDocument();
    expect(screen.getByText('Quota')).toBeInTheDocument();
    expect(screen.getAllByText('80%').length).toBeGreaterThan(0); // 120 - 2 * 20 for the second seller
    expect(screen.getByText('Recent badges')).toBeInTheDocument();
    expect(screen.getByTitle('Closer')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Change weights' })).toBeNull();
    await waitFor(() => expect(seen[0]).toContain('period=month'));
    await userEvent.click(screen.getByRole('tab', { name: 'This week' }));
    await waitFor(() => expect(seen.some((u) => u.includes('period=week'))).toBe(true));
  });
});

describe('TV leaderboard', () => {
  it('draws the podium, the table with movement, the team column and the footer', async () => {
    server.use(noRefresh, http.get('/api/v1/call-centre/leaderboard', () => HttpResponse.json({ data: ccBoard() })));
    renderApp(<CallCentreTvPage />, { msgs });
    expect(await screen.findByText('Leaderboard · November')).toBeInTheDocument();
    expect(screen.getByText('Overall score: QA 40% · CSAT 30% · calls 20% · adherence 10%')).toBeInTheDocument();
    expect(screen.getByText('Team, this month')).toBeInTheDocument();
    expect(screen.getByText('3,815')).toBeInTheDocument();
    expect(screen.getByText('of 5 · 1,284 responses')).toBeInTheDocument();
    expect(screen.getByText('81%')).toBeInTheDocument();
    expect(screen.getByText('Target 80% in 20 s')).toBeInTheDocument();
    expect(screen.getByText('QA 68 → 81')).toBeInTheDocument();
    expect(screen.getByText('Top 5 of 24 agents · refreshes every 60 s')).toBeInTheDocument();
    expect(screen.getByText('Coaching notes and the support list never show on TV')).toBeInTheDocument();
    expect(screen.getByText('Bisi Akande')).toBeInTheDocument(); // rank 4 is in the table, not the podium
  });

  it('shows the sales board in the same layout', async () => {
    server.use(noRefresh, http.get('/api/v1/gamification/sales-board', () => HttpResponse.json({ data: salesBoard() })));
    renderApp(<SalesTvPage />, { msgs });
    expect(await screen.findByText('Leaderboard · November')).toBeInTheDocument();
    expect(screen.getByText('Value won')).toBeInTheDocument();
    expect(screen.getByText('Quota attainment')).toBeInTheDocument();
    expect(screen.getByText('88%')).toBeInTheDocument();
    expect(screen.getByText('Musa Dan')).toBeInTheDocument();
  });
});
