import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import dashboards from '../../messages/en/dashboards.json';
import forecasting from '../../messages/en/forecasting.json';
import gamification from '../../messages/en/gamification.json';
import insights from '../../messages/en/insights.json';
import territories from '../../messages/en/territories.json';
import { server } from '@/test/msw';
import { messages, renderApp } from '@/test/render';
import { Cohort, Gauge, Heatmap } from './dashboards/advanced-widgets';
import { ForecastPage } from './forecasting/forecast-page';
import { LeaderTable } from './gamification/gamification-page';
import { InsightsPage } from './insights/insights-page';
import { TerritoriesPage } from './territories/territories-page';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/', useParams: () => ({ tenant: 'acme' }) };
});

const msgs = { ...messages, dashboards, forecasting, gamification, insights, territories };
const noRefresh = http.post('/api/v1/auth/refresh', () => new HttpResponse(null, { status: 401 }));

// Catalog parity for the W4-7 namespaces: same keys and ICU arguments in fr and pcm.
const DIR = join(__dirname, '../../messages');
type Json = { [k: string]: string | Json };
const load = (loc: string, ns: string): Json => JSON.parse(readFileSync(join(DIR, loc, `${ns}.json`), 'utf8')) as Json;
const flat = (o: Json, p = ''): [string, string][] => Object.entries(o).flatMap(([k, v]) => (typeof v === 'object' ? flat(v, `${p}${k}.`) : [[`${p}${k}`, v] as [string, string]]));
const args = (s: string) => [...s.matchAll(/\{\s*([A-Za-z_]\w*)\s*[,}]/g)].map((m) => m[1]!).filter((a) => !['one', 'other', 'plural'].includes(a)).sort().join(',');

describe.each(['fr', 'pcm'])('%s catalogs for revenue features', (loc) => {
  it.each(['forecasting', 'territories', 'insights', 'gamification', 'joinedReports', 'dashboards'])('%s has every English key with the same ICU arguments', (ns) => {
    const en = Object.fromEntries(flat(load('en', ns)));
    const tr = Object.fromEntries(flat(load(loc, ns)));
    expect(Object.keys(tr).sort()).toEqual(Object.keys(en).sort());
    for (const [k, v] of Object.entries(en)) {
      expect(args(tr[k]!), k).toBe(args(v));
      expect(tr[k]!.trim(), k).not.toBe('');
    }
  });
});

describe('advanced dashboard widgets', () => {
  it('renders a gauge with its band, percentage and target', () => {
    renderApp(<Gauge d={{ kind: 'GAUGE', value: 950, target: 1000, pct: 95, band: 'good' }} />, { msgs });
    expect(screen.getByTestId('gauge')).toHaveAttribute('data-band', 'good');
    expect(screen.getByRole('img', { name: '95%' })).toBeInTheDocument();
    expect(screen.getByText(/950/)).toBeInTheDocument();
  });

  it('renders a heatmap grid with row and column labels, and an empty state', () => {
    const { unmount } = renderApp(<Heatmap d={{ kind: 'HEATMAP', xLabels: ['WON', 'LOST'], yLabels: ['2026-10'], cells: [[3, null]], min: 3, max: 3 }} />, { msgs });
    expect(screen.getByText('WON')).toBeInTheDocument();
    expect(screen.getByText('2026-10')).toBeInTheDocument();
    expect(screen.getByText('3')).toBeInTheDocument();
    unmount();
    renderApp(<Heatmap d={{ kind: 'HEATMAP', xLabels: [], yLabels: [], cells: [], min: null, max: null }} />, { msgs });
    expect(screen.getByText('No data')).toBeInTheDocument();
  });

  it('renders cohort retention percentages and leaves unreached periods blank', () => {
    renderApp(<Cohort d={{ kind: 'COHORT', offsets: [0, 1], cohorts: [{ key: '2026-09', label: '2026-09', size: 4, retention: [25, null] }] }} />, { msgs });
    expect(screen.getByText('25%')).toBeInTheDocument();
    expect(screen.getByText('2026-09')).toBeInTheDocument();
  });
});

describe('leaderboard', () => {
  it('shows ranks, names and metric values (money in major units)', () => {
    renderApp(<LeaderTable metric="won_count" rows={[{ rank: 1, memberId: 'a', name: 'Ada Obi', value: 7 }, { rank: 2, memberId: 'b', name: 'Tunde', value: 5 }]} />, { msgs });
    const items = screen.getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent('Ada Obi');
    expect(items[0]).toHaveTextContent('7');
  });
});

describe('forecast page', () => {
  it('prompts to set up a fiscal calendar when none exists', async () => {
    server.use(
      noRefresh,
      http.get('/api/v1/fiscal/periods', () => HttpResponse.json({ data: [] })),
      http.get('/api/v1/fiscal/current', () => HttpResponse.json({ data: null })),
    );
    renderApp(<ForecastPage />, { msgs });
    expect(await screen.findByText('No fiscal calendar yet')).toBeInTheDocument();
  });

  it('lists people with category totals, quota and attainment', async () => {
    const z = { PIPELINE: 0, BEST_CASE: 0, COMMIT: 0, CLOSED: 0 };
    server.use(
      noRefresh,
      http.get('/api/v1/fiscal/periods', () => HttpResponse.json({ data: [{ id: 'q', name: 'FY2026 Q4', kind: 'QUARTER', startsOn: '2026-10-01', endsOn: '2026-12-31' }] })),
      http.get('/api/v1/fiscal/current', () => HttpResponse.json({ data: { id: 'q', name: 'FY2026 Q4', kind: 'QUARTER', startsOn: '2026-10-01', endsOn: '2026-12-31' } })),
      http.get('/api/v1/forecast', ({ request }) => {
        const territory = new URL(request.url).searchParams.get('view') === 'territory';
        return HttpResponse.json({ data: territory ? { period: {}, rows: [] } : { period: {}, unassigned: z, submissions: [{ memberId: 'm1', submittedAt: '2026-11-26T16:40:00Z' }], totals: { quota: 100000, closed: 40000, commit: 40000, bestCase: 40000, pipeline: 0 }, rows: [{ memberId: 'm1', name: 'Ada Obi', own: z, rollup: z, adjusted: z, forecast: { ...z, CLOSED: 40000 }, quota: 100000, quotaDerived: false, attainmentPct: 40, adjustedCategories: ['COMMIT'] }] } });
      }),
    );
    renderApp(<ForecastPage />, { msgs });
    expect(await screen.findByText('Ada Obi')).toBeInTheDocument();
    expect(screen.getAllByText('40%').length).toBeGreaterThan(0);
    expect(screen.getByText(/adjusted/)).toBeInTheDocument();
    expect(screen.getByText('Submitted')).toBeInTheDocument();
    expect(screen.getByText('1 of 1 submitted', { exact: false })).toBeInTheDocument();
    expect(screen.getByText('Submit team forecast')).toBeInTheDocument();
  });
});

describe('territories page', () => {
  it('shows an empty state and then the territory tree with account counts', async () => {
    server.use(noRefresh, http.get('/api/v1/records/territoryModel', () => HttpResponse.json({ data: [], pageInfo: { endCursor: null, hasNextPage: false } })));
    const { unmount } = renderApp(<TerritoriesPage />, { msgs });
    expect(await screen.findByText('No territory models yet')).toBeInTheDocument();
    unmount();

    server.use(
      noRefresh,
      http.get('/api/v1/records/territoryModel', () => HttpResponse.json({ data: [{ id: 'm', name: 'FY27', status: 'ACTIVE' }], pageInfo: { endCursor: null, hasNextPage: false } })),
      http.post('/api/v1/records/territory/query', () => HttpResponse.json({ data: [
        { id: 'ng', name: 'Nigeria', parentId: null, modelId: 'm', criteria: { 'address.country': { eq: 'NG' } } },
        { id: 'lg', name: 'Lagos', parentId: 'ng', modelId: 'm', criteria: { 'address.state': { in: ['Lagos'] } } },
      ], pageInfo: { endCursor: null, hasNextPage: false } })),
      http.get('/api/v1/territories/summary/m', () => HttpResponse.json({ data: [{ territoryId: 'lg', object: 'company', count: 12 }] })),
    );
    renderApp(<TerritoriesPage />, { msgs });
    expect(await screen.findByText('Lagos')).toBeInTheDocument();
    expect(screen.getByText('12')).toBeInTheDocument();
    expect(screen.getByText(/address.state in Lagos/)).toBeInTheDocument();
  });
});

describe('insights page', () => {
  it('asks a question and draws the answer', async () => {
    server.use(
      noRefresh,
      http.get('/api/v1/scoring/opportunity/top', () => HttpResponse.json({ data: [] })),
      http.post('/api/v1/insights/ask', () => HttpResponse.json({ data: { translation: { interpretation: 'Count of Companies grouped by region', source: 'heuristic', notes: [] }, chart: { points: [{ key: 'Lagos', label: 'Lagos', value: 3 }, { key: 'FCT', label: 'FCT', value: 1 }] } } })),
    );
    renderApp(<InsightsPage />, { msgs });
    await userEvent.click(await screen.findByRole('tab', { name: 'Ask a question' }));
    await userEvent.type(screen.getByLabelText('Your question'), 'accounts by region');
    await userEvent.click(screen.getByRole('button', { name: 'Ask' }));
    expect(await screen.findByText('Count of Companies grouped by region')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText('Lagos')).toBeInTheDocument());
  });
});
