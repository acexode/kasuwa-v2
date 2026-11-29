import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@kasuwa/ui';
import sales from '../../../messages/en/sales.json';
import { server } from '@/test/msw';
import { parseCriteria } from './assignment-admin-page';
import { LeadConvertDialog } from './lead-convert';
import { buildOrgTree } from './org-tree';
import { PipelineBoardPage } from './pipeline-board-page';
import { keyFromName, moveItem, requirableFields, toDraft, toPayload, validateDraft } from './stage-draft';
import { formatTotals, moveTargets, needsReason } from './totals';
import { HierarchyWidget, OrgChartWidget } from './widgets';
import type { WidgetProps } from '@/features/layouts/types';
import type { Stage } from './api';

vi.mock('@/shell/notify', () => ({ notify: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/shell/page-chrome', () => ({ BreadcrumbSlot: () => null, PageActions: () => null }));

function renderIt(ui: ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" messages={{ sales }}>
        <TooltipProvider>{ui}</TooltipProvider>
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}
const useAbsoluteFetch = () => {
  const real = globalThis.fetch;
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => real(typeof input === 'string' ? new URL(input, 'http://localhost').toString() : input, init));
};

const stage = (key: string, over: Partial<Stage> = {}): Stage => ({ id: key, key, name: key, probability: 10, type: 'OPEN', rotAfterDays: null, color: null, checklist: [], tips: null, position: 0, requiredFields: [], ...over });

describe('catalogs', () => {
  const DIR = join(__dirname, '../../../messages');
  type Json = { [k: string]: string | Json };
  const flat = (o: Json, p = ''): [string, string][] => Object.entries(o).flatMap(([k, v]) => (typeof v === 'object' ? flat(v, `${p}${k}.`) : [[`${p}${k}`, v] as [string, string]]));
  const args = (s: string) => [...s.matchAll(/\{\s*([A-Za-z_]\w*)\s*[,}]/g)].map((m) => m[1]!).filter((a) => !['one', 'other', 'plural'].includes(a)).sort().join(',');
  const load = (loc: string) => Object.fromEntries(flat(JSON.parse(readFileSync(join(DIR, loc, 'sales.json'), 'utf8')) as Json));
  it.each(['fr', 'pcm'])('%s has every English key with the same ICU arguments', (loc) => {
    const en = load('en');
    const tr = load(loc);
    expect(Object.keys(tr).sort()).toEqual(Object.keys(en).sort());
    for (const [k, v] of Object.entries(en)) {
      expect(args(tr[k]!), k).toBe(args(v));
      expect(tr[k]!.trim(), k).not.toBe('');
    }
  });
});

describe('pure helpers', () => {
  it('formats per-currency totals', () => {
    expect(formatTotals({ NGN: '150000' }, 'en')).toBe('₦1,500.00');
    expect(formatTotals({ NGN: '100', USD: '250' }, 'en')).toBe('₦1.00 + $2.50');
    expect(formatTotals({ NGN: '0' })).toBe('–');
    expect(formatTotals(undefined)).toBe('–');
  });

  it('picks move targets and decides when a reason is needed', () => {
    expect(moveTargets([stage('A'), stage('B'), stage('C')], 'B').map((s) => s.key)).toEqual(['A', 'C']);
    expect(needsReason(stage('W', { type: 'WON' }))).toBe(true);
    expect(needsReason(stage('A'))).toBe(false);
  });

  it('builds an org tree from reportsTo edges and survives cycles', () => {
    const n = (id: string, name: string, isPrimary = false) => ({ personId: id, name, jobTitle: null, influence: null, isPrimary, roles: [] });
    const tree = buildOrgTree({ nodes: [n('a', 'Ada', true), n('b', 'Bayo'), n('c', 'Chi')], edges: [{ from: 'b', to: 'a', type: 'reportsTo' }, { from: 'c', to: 'b', type: 'reportsTo' }] });
    expect(tree.map((r) => r.name)).toEqual(['Ada']);
    expect(tree[0]!.reports[0]!.reports[0]!.name).toBe('Chi');
    const cyc = buildOrgTree({ nodes: [n('x', 'X'), n('y', 'Y')], edges: [{ from: 'x', to: 'y', type: 'reportsTo' }, { from: 'y', to: 'x', type: 'reportsTo' }] });
    expect(cyc.length).toBeGreaterThan(0);
    const count = (list: typeof cyc): number => list.reduce((a, r) => a + 1 + count(r.reports), 0);
    expect(count(cyc)).toBe(2);
  });

  it('validates and serialises stage drafts', () => {
    const drafts = [
      { key: 'NEW', name: 'New', probability: '10', type: 'OPEN' as const, rotAfterDays: '7', tips: ' call ', checklist: 'Find budget; Book demo', requiredFields: ['amount'] },
      { key: 'NEW', name: '', probability: '200', type: 'OPEN' as const, rotAfterDays: '', tips: '', checklist: '', requiredFields: [] },
    ];
    const p = validateDraft(drafts);
    expect(p).toEqual(expect.arrayContaining([{ index: 1, field: 'key', code: 'duplicate' }, { index: 1, field: 'name', code: 'required' }, { index: 1, field: 'probability', code: 'range' }]));
    expect(validateDraft([drafts[0]!]).some((x) => x.code === 'count')).toBe(true);
    expect(validateDraft([{ ...drafts[0]!, type: 'WON' }, { ...drafts[0]!, key: 'LOST', type: 'LOST' }]).some((x) => x.code === 'open')).toBe(true);

    const prev = [stage('NEW', { checklist: [{ id: 'keep-me', label: 'Find budget' }] })];
    const payload = toPayload([drafts[0]!, { key: 'WON', name: 'Won', probability: '5', type: 'WON', rotAfterDays: '9', tips: '', checklist: '', requiredFields: ['x'] }], prev);
    expect(payload[0]).toMatchObject({ rotAfterDays: 7, tips: 'call', probability: 10 });
    expect(payload[0]!.checklist[0]).toEqual({ id: 'keep-me', label: 'Find budget' });
    expect(payload[0]!.checklist[1]!.id).toMatch(/^new_2_/);
    expect(payload[1]).toMatchObject({ probability: 100, rotAfterDays: null, requiredFields: ['x'] });
    expect(payload[0]).toMatchObject({ requiredFields: ['amount'] });
    expect(toDraft(stage('Z', { rotAfterDays: 3, tips: 't', checklist: [{ id: 'a', label: 'One' }, { id: 'b', label: 'Two' }] }))).toMatchObject({ rotAfterDays: '3', checklist: 'One; Two' });
  });

  it('derives stage keys and moves list items', () => {
    expect(keyFromName('Send proposal!')).toBe('SEND_PROPOSAL');
    expect(keyFromName('3rd call')).toBe('S_3RD_CALL');
    expect(moveItem([1, 2, 3], 0, 1)).toEqual([2, 1, 3]);
    expect(moveItem([1, 2, 3], 0, -1)).toEqual([1, 2, 3]);
  });

  it('parses the rule criteria box', () => {
    expect(parseCriteria('')).toEqual({ ok: true, value: null });
    expect(parseCriteria('{"source":{"eq":"WEB"}}')).toEqual({ ok: true, value: { source: { eq: 'WEB' } } });
    expect(parseCriteria('{oops')).toEqual({ ok: false });
    expect(parseCriteria('[1]')).toEqual({ ok: false });
  });
});

const pipelines = [{ id: 'p1', name: 'Sales pipeline', description: null, isDefault: true, isActive: true, blueprintId: null, stages: [] }];
const board = {
  pipeline: { id: 'p1', name: 'Sales pipeline', isDefault: true },
  stages: [
    { ...stage('QUALIFICATION', { name: 'Qualification', probability: 10 }), count: 1, rottingCount: 1, total: { NGN: '100000' }, weighted: { NGN: '10000' } },
    { ...stage('WON', { name: 'Won', type: 'WON', probability: 100 }), count: 0, rottingCount: 0, total: {}, weighted: {} },
  ],
};

describe('PipelineBoardPage', () => {
  beforeEach(() => useAbsoluteFetch());
  afterEach(() => vi.unstubAllGlobals());

  const mount = (patched: unknown[] = []) => {
    server.use(
      http.get('*/api/v1/sales/pipelines', () => HttpResponse.json({ data: pipelines })),
      http.get('*/api/v1/sales/pipelines/p1/board', () => HttpResponse.json({ data: board })),
      http.get('*/api/v1/records/opportunity', () => HttpResponse.json({ data: [{ id: 'o1', name: 'Big deal', stage: 'QUALIFICATION', amount: { amountMinor: '100000', currencyCode: 'NGN' }, isRotting: true, rottingSince: '2026-11-01T00:00:00Z', updatedAt: 'v1' }], pageInfo: { hasNextPage: false }, totalCount: 1 })),
      http.get('*/api/v1/metadata/objects', () => HttpResponse.json({ data: [{ id: 'obj', apiName: 'opportunity', labelSingular: 'Deal', labelPlural: 'Deals', isActive: true, fields: [{ id: 'f', apiName: 'winLossReason', label: 'Reason', type: 'SELECT', isActive: true, position: 1, options: [{ value: 'PRICE', label: 'Price' }] }] }], pageInfo: { hasNextPage: false }, totalCount: 1 })),
      http.patch('*/api/v1/records/opportunity/o1', async ({ request }) => { patched.push(await request.json()); return HttpResponse.json({ data: {} }); }),
    );
    return renderIt(<PipelineBoardPage />);
  };

  it('shows stage totals, weighted totals, the deal and its rotting badge', async () => {
    mount();
    expect(await screen.findByText('Big deal')).toBeInTheDocument();
    expect(screen.getByTestId('total-QUALIFICATION')).toHaveTextContent('₦1.0k');
    expect(screen.getByTestId('total-QUALIFICATION')).toHaveAttribute('title', '₦1,000.00');
    expect(screen.getByTestId('weighted-QUALIFICATION')).toHaveTextContent('₦100 weighted');
    expect(screen.getByTestId('board-summary')).toHaveTextContent('₦1.0k open · ₦100 weighted · 1 deals');
    expect(within(screen.getByTestId('deal-o1')).getByText('Quiet for 7+ days')).toBeInTheDocument();
  });

  it('asks for a reason before closing a deal, then sends stage and reason together', async () => {
    const patched: unknown[] = [];
    mount(patched);
    await screen.findByText('Big deal');
    await userEvent.click(within(screen.getByTestId('deal-o1')).getByRole('button', { name: 'Move deal' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Move to Won' }));
    const dialog = await screen.findByRole('dialog');
    const confirm = within(dialog).getByRole('button', { name: 'Close deal' });
    expect(confirm).toBeDisabled();
    expect(patched).toHaveLength(0);
    await userEvent.click(within(dialog).getByRole('combobox'));
    await userEvent.click(await screen.findByRole('option', { name: 'Price' }));
    await userEvent.click(confirm);
    await waitFor(() => expect(patched).toEqual([{ stage: 'WON', winLossReason: 'PRICE' }]));
  });
});

describe('widgets', () => {
  beforeEach(() => useAbsoluteFetch());
  afterEach(() => vi.unstubAllGlobals());
  const props = (object: string) => ({ widget: { id: 'w', type: 'CUSTOM', title: '', config: {}, grid: { x: 0, y: 0, w: 1, h: 1 }, position: 0 }, object, objectMeta: { fields: [] }, recordId: 'r1', record: { id: 'r1' } }) as unknown as WidgetProps;
  const node = (id: string, name: string, children: unknown[] = [], rollup = {}) => ({ id, name, accountType: 'B2B', depth: 0, own: { contacts: 0, openDeals: 0, openAmount: {}, wonAmount: {} }, rollup: { accounts: 1, contacts: 2, openDeals: 3, openAmount: { NGN: '5000' }, wonAmount: {}, ...rollup }, children });

  it('renders the account hierarchy with rollups and marks the current account', async () => {
    server.use(http.get('*/api/v1/sales/accounts/r1/hierarchy', () => HttpResponse.json({ data: { rootId: 'root', ancestors: [{ id: 'root', name: 'Group' }], tree: node('root', 'Group', [node('r1', 'Subsidiary')], { accounts: 2 }) } })));
    renderIt(<HierarchyWidget {...props('company')} />);
    const tree = await screen.findByTestId('account-hierarchy');
    expect(within(tree).getByText('Group')).toBeInTheDocument();
    expect(within(tree).getByText('Subsidiary').closest('div')).toHaveAttribute('aria-current', 'true');
    expect(within(tree).getAllByText(/open deals?/)[0]).toHaveTextContent('2 accounts');
  });

  it('shows a plain message for an account without a hierarchy', async () => {
    server.use(http.get('*/api/v1/sales/accounts/r1/hierarchy', () => HttpResponse.json({ data: { rootId: 'r1', ancestors: [], tree: node('r1', 'Solo') } })));
    renderIt(<HierarchyWidget {...props('company')} />);
    expect(await screen.findByText('This account has no parent or child accounts.')).toBeInTheDocument();
  });

  it('renders the org chart with influence and reporting lines', async () => {
    server.use(http.get('*/api/v1/sales/accounts/r1/relationship-map', () => HttpResponse.json({ data: {
      nodes: [
        { personId: 'a', name: 'Ada Boss', jobTitle: 'CEO', influence: 'HIGH', isPrimary: true, roles: [{ id: '1', role: 'Decision maker', influence: 'HIGH' }] },
        { personId: 'b', name: 'Bayo Report', jobTitle: null, influence: 'LOW', isPrimary: false, roles: [] },
      ],
      edges: [{ from: 'b', to: 'a', type: 'reportsTo' }],
    } })));
    renderIt(<OrgChartWidget {...props('company')} />);
    const chart = await screen.findByTestId('org-chart');
    expect(within(chart).getByText('High influence')).toBeInTheDocument();
    expect(within(chart).getByText('Primary')).toBeInTheDocument();
    const ada = within(chart).getByText('Ada Boss').closest('li')!;
    expect(within(ada).getByText('Bayo Report')).toBeInTheDocument(); // nested under the boss
  });
});

describe('LeadConvertDialog', () => {
  beforeEach(() => useAbsoluteFetch());
  afterEach(() => vi.unstubAllGlobals());

  it('previews, links a duplicate, creates an opportunity and shows the result', async () => {
    const bodies: unknown[] = [];
    server.use(
      http.get('*/api/v1/leads/l1/convert-preview', () => HttpResponse.json({ data: {
        isConverted: false,
        mapped: { person: { name: { firstName: 'Ngozi', lastName: 'Eze' } }, company: { name: 'Zenith Foods' }, opportunity: { name: 'Zenith Foods - opportunity' } },
        candidates: { person: [{ id: 'abcdef12-0000', score: 1 }], company: [{ id: '99999999-1111', score: 0.5 }] },
      } })),
      http.post('*/api/v1/leads/l1/convert', async ({ request }) => { bodies.push(await request.json()); return HttpResponse.json({ data: { leadId: 'l1', personId: 'p9', companyId: 'c9', opportunityId: 'o9', linked: { person: true, company: false } } }); }),
    );
    const done = vi.fn();
    renderIt(<LeadConvertDialog leadId="l1" open onOpenChange={() => undefined} onDone={done} />);
    const step1 = await screen.findByTestId('convert-step-1');
    expect(within(step1).getByText('Ngozi Eze')).toBeInTheDocument();
    expect(within(step1).getByText('Zenith Foods')).toBeInTheDocument();
    expect(within(step1).queryByText('99999999')).toBeNull(); // below the duplicate threshold
    await userEvent.click(within(step1).getByRole('checkbox'));
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Create a deal' }));
    await userEvent.type(screen.getByLabelText('Amount'), '1,500.50');
    await userEvent.click(screen.getByRole('button', { name: 'Convert' }));
    const result = await screen.findByTestId('convert-result');
    expect(within(result).getByText('Linked existing contact')).toBeInTheDocument();
    expect(within(result).getByText('Account created')).toBeInTheDocument();
    expect(bodies).toEqual([{ personId: 'abcdef12-0000', opportunity: { amount: { amountMinor: '150050', currencyCode: 'NGN' } } }]);
    expect(done).toHaveBeenCalled();
  });

  it('refuses to proceed when the lead is already converted', async () => {
    server.use(http.get('*/api/v1/leads/l2/convert-preview', () => HttpResponse.json({ data: { isConverted: true, mapped: { person: {}, company: {}, opportunity: {} }, candidates: { person: [], company: [] } } })));
    renderIt(<LeadConvertDialog leadId="l2" open onOpenChange={() => undefined} />);
    expect(await screen.findByText('This lead is already converted.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
  });
});

describe('required fields per stage', () => {
  it('offers only fields an admin can require', () => {
    const f = (apiName: string, type = 'TEXT') => ({ apiName, type, isActive: true });
    expect(requirableFields([f('amount'), f('stage'), f('createdAt'), f('probability'), f('weightedAmount'), f('closeDate'), f('position', 'POSITION')]).map((x) => x.apiName)).toEqual(['amount', 'closeDate']);
  });
});
