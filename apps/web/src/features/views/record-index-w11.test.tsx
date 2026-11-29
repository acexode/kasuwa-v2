import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as React from 'react';
import { http, HttpResponse } from 'msw';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import filter from '../../../messages/en/filter.json';
import views from '../../../messages/en/views.json';
import type { FieldMetadata, RecordRow } from '@/lib/contracts';
import { server } from '@/test/msw';
import { messages, renderApp } from '@/test/render';
import { dealFlag, stageAge } from './deal-card';
import { dealSummary, ownerSelection, pinnedPipeline, withOwners, withPipeline } from './deals-header';
import { FilterBar } from './filter-builder';
import { PaginationFooter, pageWindow } from './pagination';
import { quickFiltersFor } from './quick-filters';
import { StageGatePanel, gateState } from './stage-gate-panel';
import { subLineFields } from './title-cell';
import { ViewTypeSwitch } from './view-switcher';
import type { ViewDto } from './model';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/', useParams: () => ({ tenant: 'acme' }) };
});

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, value: 600 });
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, value: 1200 });
});

const msgs = { ...messages, views, filter };
const f = (apiName: string, type: FieldMetadata['type'], extra: Partial<FieldMetadata> = {}): FieldMetadata => ({
  id: `id-${apiName}`, objectId: 'o', apiName, label: apiName[0]!.toUpperCase() + apiName.slice(1), type, isSystem: false, isCustom: false, isNullable: true, isActive: true, position: 0, ...extra,
});
const leadFields: FieldMetadata[] = [
  f('name', 'FULL_NAME'),
  f('ownerId', 'RELATION', { label: 'Owner', relation: { kind: 'MANY_TO_ONE', targetObject: 'tenantMember' } }),
  f('status', 'SELECT', { label: 'Status', options: [{ value: 'NEW', label: 'New' }, { value: 'QUALIFIED', label: 'Qualified' }] }),
  f('source', 'SELECT', { label: 'Source', options: [{ value: 'WEB', label: 'Website' }] }),
  f('rating', 'SELECT', { label: 'Rating', options: [{ value: 'HOT', label: 'Hot' }] }),
];

describe('pagination footer', () => {
  it('computes the window and page count', () => {
    expect(pageWindow(1, 25, 64)).toEqual({ from: 1, to: 25, pages: 3 });
    expect(pageWindow(3, 25, 64)).toEqual({ from: 51, to: 64, pages: 3 });
    expect(pageWindow(1, 25, 0)).toEqual({ from: 0, to: 0, pages: 1 });
    expect(pageWindow(9, 50, 64)).toEqual({ from: 51, to: 64, pages: 2 });
  });

  it('shows the range, pages the rows and changes the page size', async () => {
    const onPage = vi.fn();
    const onSize = vi.fn();
    renderApp(<PaginationFooter page={2} size={25} total={64} onPage={onPage} onSize={onSize} />, { msgs });
    expect(screen.getByTestId('row-count')).toHaveTextContent('Showing 26–50 of 64');
    expect(screen.getByTestId('page-label')).toHaveTextContent('Page 2 of 3');
    await userEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(onPage).toHaveBeenLastCalledWith(3);
    await userEvent.click(screen.getByRole('button', { name: 'Previous page' }));
    expect(onPage).toHaveBeenLastCalledWith(1);
    await userEvent.click(screen.getByRole('tab', { name: '100' }));
    expect(onSize).toHaveBeenCalledWith(100);
    expect(screen.getByRole('tab', { name: '25' })).toHaveAttribute('aria-selected', 'true');
  });

  it('disables previous on the first page and next on the last', () => {
    renderApp(<PaginationFooter page={1} size={25} total={20} onPage={() => undefined} onSize={() => undefined} />, { msgs });
    expect(screen.getByRole('button', { name: 'Previous page' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Next page' })).toBeDisabled();
  });
});

describe('filter chips', () => {
  it('chooses chips from the fields the object has', () => {
    expect(quickFiltersFor('lead', leadFields).map((q) => q.path)).toEqual(['ownerId', 'status', 'source']);
    // A chip with no field behind it (State / LGA, Language, DND ...) does not exist.
    expect(quickFiltersFor('lead', [f('name', 'FULL_NAME')])).toEqual([]);
    expect(quickFiltersFor('opportunity', [f('closeDate', 'DATE'), f('amount', 'CURRENCY'), f('isRotting', 'BOOLEAN')]).map((q) => [q.path, q.kind])).toEqual([['closeDate', 'generic'], ['amount.amountMinor', 'generic'], ['isRotting', 'toggle']]);
  });

  it('a select chip writes an "any of" condition and clears it again', async () => {
    server.use(http.get('/api/v1/members/directory', () => HttpResponse.json({ data: [{ id: 'm1', name: 'Tunde B.', email: 't@x.ng' }] })));
    const onChange = vi.fn();
    const Harness = () => {
      const [v, setV] = React.useState<Record<string, unknown>>({});
      return <FilterBar object="lead" fields={leadFields} value={v} onChange={(n) => { onChange(n); setV(n); }} />;
    };
    renderApp(<Harness />, { msgs });
    await userEvent.click(screen.getByTestId('chip-status'));
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Qualified' }));
    expect(onChange).toHaveBeenLastCalledWith({ status: { in: ['QUALIFIED'] } });
    await userEvent.click(screen.getByRole('checkbox', { name: 'New' }));
    expect(onChange).toHaveBeenLastCalledWith({ status: { in: ['QUALIFIED', 'NEW'] } });
    // The chip shows what it filters on.
    expect(screen.getByTestId('chip-status')).toHaveTextContent('Status: Qualified, New');
    await userEvent.click(screen.getByRole('checkbox', { name: 'New' }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Qualified' }));
    expect(onChange).toHaveBeenLastCalledWith({});
  });

  it('the member chip lists workspace members and filters on the owner', async () => {
    server.use(http.get('/api/v1/members/directory', () => HttpResponse.json({ data: [{ id: 'm1', name: 'Tunde B.', email: 't@x.ng' }] })));
    const onChange = vi.fn();
    renderApp(<FilterBar object="lead" fields={leadFields} value={{}} onChange={onChange} />, { msgs });
    await waitFor(() => expect(screen.getByTestId('chip-ownerId')).toBeInTheDocument());
    await userEvent.click(screen.getByTestId('chip-ownerId'));
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Tunde B.' }));
    expect(onChange).toHaveBeenCalledWith({ ownerId: { in: ['m1'] } });
  });

  it('a toggle chip writes and removes a boolean condition', async () => {
    const onChange = vi.fn();
    const fields = [f('name', 'TEXT'), f('isRotting', 'BOOLEAN', { label: 'Rotting' })];
    const Harness = () => {
      const [v, setV] = React.useState<Record<string, unknown>>({});
      return <FilterBar object="opportunity" fields={fields} value={v} onChange={(n) => { onChange(n); setV(n); }} />;
    };
    renderApp(<Harness />, { msgs });
    await userEvent.click(screen.getByTestId('chip-isRotting'));
    expect(onChange).toHaveBeenLastCalledWith({ isRotting: { eq: true } });
    expect(screen.getByTestId('chip-isRotting')).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(screen.getByTestId('chip-isRotting'));
    expect(onChange).toHaveBeenLastCalledWith({});
  });

  it('keeps conditions on other fields when a chip changes', async () => {
    const onChange = vi.fn();
    renderApp(<FilterBar object="lead" fields={leadFields} value={{ rating: { in: ['HOT'] } }} onChange={onChange} />, { msgs });
    await userEvent.click(screen.getByTestId('chip-status'));
    await userEvent.click(await screen.findByRole('checkbox', { name: 'New' }));
    expect(onChange).toHaveBeenLastCalledWith({ and: [{ rating: { in: ['HOT'] } }, { status: { in: ['NEW'] } }] });
  });
});

describe('deal helpers', () => {
  const t = (k: string, v?: Record<string, unknown>) => `${k}${v?.days !== undefined ? `:${v.days}` : ''}`;
  const now = new Date(2026, 10, 27, 10, 0, 0);

  it('flags a deal closing today or overdue before it flags a stale one', () => {
    expect(dealFlag({ id: '1', closeDate: '2026-11-27', isRotting: true } as RecordRow, now, t)).toEqual({ tone: 'danger', text: 'dealClosesToday' });
    expect(dealFlag({ id: '1', closeDate: '2026-11-20' } as RecordRow, now, t)).toEqual({ tone: 'danger', text: 'dealOverdue:7' });
    expect(dealFlag({ id: '1', closeDate: '2026-12-20', isRotting: true, stageEnteredAt: '2026-11-16T09:00:00' } as RecordRow, now, t)).toEqual({ tone: 'warn', text: 'dealDaysInStage:11' });
    expect(dealFlag({ id: '1', closeDate: '2026-12-20' } as RecordRow, now, t)).toBeNull();
  });

  it('writes the time in stage', () => {
    expect(stageAge({ id: '1', stageEnteredAt: '2026-11-27T01:00:00' } as RecordRow, now)).toBe('today');
    expect(stageAge({ id: '1', stageEnteredAt: '2026-11-18T01:00:00' } as RecordRow, now)).toBe('9d');
    expect(stageAge({ id: '1' } as RecordRow, now)).toBeNull();
  });

  it('sums open, weighted and won from per-stage totals', () => {
    const totals = new Map<string | null, { count: number; total: number | null }>([
      ['Q', { count: 3, total: 1000 }], ['D', { count: 2, total: 2000 }], ['W', { count: 9, total: 5000 }], ['L', { count: 4, total: 700 }],
    ]);
    const stages = [{ value: 'Q', probability: 10, won: false, lost: false }, { value: 'D', probability: 25, won: false, lost: false }, { value: 'W', probability: 100, won: true, lost: false }, { value: 'L', probability: 0, won: false, lost: true }];
    expect(dealSummary(totals, stages)).toEqual({ open: 3000, weighted: 600, won: 5000, openCount: 5 });
  });

  it('pins the board to a pipeline and to owners without touching other conditions', () => {
    const base = { status: { in: ['A'] } };
    const pinned = withPipeline(base, 'p1');
    expect(pinnedPipeline(pinned)).toBe('p1');
    expect(withPipeline(pinned, null)).toEqual(base);
    expect(ownerSelection(withOwners(base, 'ownerId', ['m1', 'm2']), 'ownerId')).toEqual(['m1', 'm2']);
    expect(withOwners(withOwners(base, 'ownerId', ['m1']), 'ownerId', [])).toEqual(base);
  });

  it('draws the second title line from the fields the object has', () => {
    expect(subLineFields('lead', leadFields).via?.apiName).toBe('source');
    expect(subLineFields('person', [f('jobTitle', 'TEXT'), f('city', 'TEXT')]).parts.map((p) => p.apiName)).toEqual(['jobTitle', 'city']);
    expect(subLineFields('task', leadFields)).toEqual({ parts: [] });
  });
});

describe('complete to move', () => {
  const items = [
    { id: 'a', label: 'Decision-maker identified' },
    { id: 'b', label: 'Quote sent and opened' },
    { id: 'c', label: 'Budget confirmed', field: 'amount' },
  ];

  it('an item is done when ticked, and a field item when its value is confirmed and not empty', () => {
    expect(gateState(items, new Set(), {}).complete).toBe(false);
    const s = gateState(items, new Set(['a', 'b', 'c']), { amount: null });
    expect(s.remaining.map((i) => i.id)).toEqual(['c']);
    expect(gateState(items, new Set(['a', 'b', 'c']), { amount: { amountMinor: '100', currencyCode: 'NGN' } }).complete).toBe(true);
    // A pre-filled value is not a confirmation.
    expect(gateState(items, new Set(['a', 'b']), { amount: { amountMinor: '100', currencyCode: 'NGN' } }).complete).toBe(false);
    expect(gateState([], new Set(), {}).complete).toBe(false);
  });

  it('moves the deal by itself once the last step is ticked', async () => {
    const onComplete = vi.fn();
    renderApp(
      <StageGatePanel open onClose={() => undefined} row={{ id: 'd1' } as RecordRow} title="Bayero Transport" fromLabel="Proposal" toLabel="Negotiation" fields={[]} items={items.slice(0, 2)} onComplete={onComplete} />,
      { msgs },
    );
    expect(screen.getByRole('dialog', { name: 'Complete to move to Negotiation' })).toBeInTheDocument();
    expect(screen.getByText(/Bayero Transport · Proposal → Negotiation/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('checkbox', { name: 'Decision-maker identified' }));
    expect(onComplete).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('checkbox', { name: 'Quote sent and opened' }));
    await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1));
    expect(onComplete).toHaveBeenCalledWith({});
  });
});

describe('view type switch', () => {
  const v = (id: string, type: ViewDto['type'], name: string) => ({ id, name, type, visibility: 'SHARED', ownerMemberId: null, sharedWith: null }) as unknown as ViewDto;

  it('opens the first saved view of the chosen type', async () => {
    const onSelect = vi.fn();
    renderApp(<ViewTypeSwitch object="lead" objectId="o" views={[v('t', 'TABLE', 'All'), v('k', 'KANBAN', 'Pipeline')]} currentId="t" fields={leadFields} canShare onSelect={onSelect} />, { msgs });
    await userEvent.click(screen.getByRole('tab', { name: 'Kanban' }));
    expect(onSelect).toHaveBeenCalledWith('k');
    expect(screen.getByRole('tab', { name: 'Table' })).toHaveAttribute('aria-selected', 'true');
    // Map has no view yet, so it is not offered.
    expect(screen.queryByRole('tab', { name: 'Map' })).toBeNull();
  });

  it('uses the deal wording and order when asked', () => {
    renderApp(<ViewTypeSwitch object="opportunity" objectId="o" views={[v('t', 'TABLE', 'All'), v('k', 'KANBAN', 'Pipeline')]} currentId="k" fields={leadFields} canShare onSelect={() => undefined} labels={{ KANBAN: 'Board', TABLE: 'List' }} order={['KANBAN', 'TABLE']} />, { msgs });
    expect(screen.getAllByRole('tab').map((x) => x.textContent)).toEqual(['Board', 'List']);
  });
});
