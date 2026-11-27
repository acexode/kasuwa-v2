import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import filter from '../../../messages/en/filter.json';
import access from '../../../messages/en/access.json';
import views from '../../../messages/en/views.json';
import type { FieldMetadata, RecordRow } from '@/lib/contracts';
import { server } from '@/test/msw';
import { messages, renderApp } from '@/test/render';
import { aggregateRecords } from './aggregate-data';
import { KanbanView } from './kanban-view';
import { dropPosition, positionBetween, sortByPosition } from './kanban-math';
import { TableView } from './table-view';
import { initialState } from './view-state';
import { ViewSwitcher } from './view-switcher';
import type { ViewDto } from './model';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/', useParams: () => ({ tenant: 'acme' }) };
});

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, value: 600 });
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, value: 1200 });
});

const msgs = { ...messages, views, filter, access };
const f = (apiName: string, type: FieldMetadata['type'], extra: Partial<FieldMetadata> = {}): FieldMetadata => ({
  id: `id-${apiName}`, objectId: 'o', apiName, label: apiName[0]!.toUpperCase() + apiName.slice(1), type, isSystem: false, isCustom: false, isNullable: true, isActive: true, position: 0, ...extra,
});
const fields: FieldMetadata[] = [
  f('name', 'TEXT'),
  f('stage', 'SELECT', { options: [{ value: 'NEW', label: 'New', position: 0 }, { value: 'WON', label: 'Won', position: 1 }] }),
  f('employees', 'NUMBER'),
];
const rows: RecordRow[] = [
  { id: 'a', name: 'Alpha', stage: 'NEW', employees: 10, position: 3, updatedAt: 'u' },
  { id: 'b', name: 'Beta', stage: 'NEW', employees: 5, position: 1, updatedAt: 'u' },
  { id: 'c', name: 'Gamma', stage: 'NEW', employees: 7, position: 2, updatedAt: 'u' },
  { id: 'd', name: 'Delta', stage: 'WON', employees: 50, position: 1, updatedAt: 'u' },
];
const view = { id: 'v', objectId: 'o', name: 'All', type: 'TABLE', icon: null, position: 0, visibility: 'SHARED', ownerMemberId: null, sharedWith: { roles: [], teams: [], programmes: [] }, filter: {}, sorts: [], groupBy: [], settings: {}, isDefault: true, fields: [] } as ViewDto;
const noRefresh = http.post('/api/v1/auth/refresh', () => new HttpResponse(null, { status: 401 }));

describe('kanban position math', () => {
  it('sorts by position with unpositioned rows last', () => {
    expect(sortByPosition([{ id: 'x', position: 5 }, { id: 'y' }, { id: 'z', position: 2 }]).map((r) => r.id)).toEqual(['z', 'x', 'y']);
    const same = [{ id: 'x' }, { id: 'y' }];
    expect(sortByPosition(same)).toBe(same);
  });
  it('finds a position between neighbours', () => {
    expect(positionBetween(1, 3)).toBe(2);
    expect(positionBetween(4, null)).toBe(5);
    expect(positionBetween(null, 4)).toBe(3);
    expect(positionBetween(null, null)).toBe(1);
  });
  it('computes the drop position, ignoring the dragged card', () => {
    const col = [{ id: 'b', position: 1 }, { id: 'c', position: 2 }, { id: 'a', position: 3 }];
    expect(dropPosition(col, 'a', 'b')).toBe(0);
    expect(dropPosition(col, 'b', null)).toBe(4);
    expect(dropPosition(col, 'a', 'c')).toBe(1.5);
    expect(dropPosition([{ id: 'q' }], 'z', null)).toBeUndefined();
  });
});

describe('KanbanView ordering and totals', () => {
  const base = { fields, settings: { kanbanField: 'stage' }, rows, cardFields: [], titleField: fields[0], onOpenRecord: vi.fn() };
  const dt = () => ({ effectAllowed: '', setData: vi.fn() });

  it('orders cards inside a column by record position', () => {
    renderApp(<KanbanView {...base} onMove={vi.fn()} />, { msgs });
    const names = within(screen.getByTestId('column-NEW')).getAllByRole('button', { name: /^(Alpha|Beta|Gamma)$/ }).map((b) => b.textContent);
    expect(names).toEqual(['Beta', 'Gamma', 'Alpha']);
  });

  it('reorders within a column when dropped on another card', () => {
    const onMove = vi.fn();
    renderApp(<KanbanView {...base} onMove={onMove} />, { msgs });
    fireEvent.dragStart(screen.getByTestId('card-a'), { dataTransfer: dt() });
    fireEvent.drop(screen.getByTestId('card-b'), { dataTransfer: dt() });
    expect(onMove).toHaveBeenCalledWith(expect.objectContaining({ id: 'a' }), 'stage', 'NEW', 0);
  });

  it('sends a position when moving to another column, placing at the end', () => {
    const onMove = vi.fn();
    renderApp(<KanbanView {...base} onMove={onMove} />, { msgs });
    fireEvent.dragStart(screen.getByTestId('card-a'), { dataTransfer: dt() });
    fireEvent.drop(screen.getByTestId('column-WON'), { dataTransfer: dt() });
    expect(onMove).toHaveBeenCalledWith(expect.objectContaining({ id: 'a' }), 'stage', 'WON', 2);
  });

  it('does nothing when a card is dropped where it already is', () => {
    const onMove = vi.fn();
    renderApp(<KanbanView {...base} onMove={onMove} />, { msgs });
    fireEvent.dragStart(screen.getByTestId('card-a'), { dataTransfer: dt() });
    fireEvent.drop(screen.getByTestId('column-NEW'), { dataTransfer: dt() });
    expect(onMove).not.toHaveBeenCalled();
  });

  it('prefers server-side column counts and totals', () => {
    const totals = new Map([['NEW', { count: 120, total: 9000 }], ['WON', { count: 3, total: 77 }]]);
    renderApp(<KanbanView {...base} settings={{ kanbanField: 'stage', kanbanAggregate: { op: 'sum', field: 'employees' } }} totals={totals} onMove={vi.fn()} />, { msgs });
    expect(screen.getByTestId('total-NEW')).toHaveTextContent('9,000');
    expect(within(screen.getByTestId('column-NEW')).getByText('120')).toBeInTheDocument();
    expect(screen.getByTestId('total-WON')).toHaveTextContent('77');
  });
});

describe('aggregateRecords', () => {
  it('uses the native endpoint and maps group keys', async () => {
    server.use(
      noRefresh,
      http.post('/api/v1/records/deal/aggregate', async ({ request }) => {
        const body = (await request.json()) as { groupBy: unknown[] };
        expect(body.groupBy).toEqual([{ field: 'stage' }]);
        return HttpResponse.json({ data: [{ group: { stage: 'NEW' }, values: { a0: 4, a1: '120' } }, { group: { stage: null }, values: { a0: 1, a1: null } }] });
      }),
    );
    const out = await aggregateRecords('deal', { groupBy: { field: 'stage' }, aggregates: [{ op: 'count' }, { op: 'sum', field: 'amount' }] });
    expect(out).toEqual([{ key: 'NEW', values: [4, 120] }, { key: null, values: [1, null] }]);
  });

  it('falls back to /charts/data when the native endpoint rejects an extended op', async () => {
    server.use(
      noRefresh,
      http.post('/api/v1/records/deal/aggregate', () => HttpResponse.json({ title: 'Bad', status: 400 }, { status: 400, headers: { 'content-type': 'application/problem+json' } })),
      http.post('/api/v1/charts/data', () => HttpResponse.json({ data: { points: [{ key: '', label: '', value: 42 }], seriesKeys: [], meta: {} } })),
    );
    expect(await aggregateRecords('deal', { aggregates: [{ op: 'percentEmpty', field: 'amount' }] })).toEqual([{ key: null, values: [42] }]);
  });
});

describe('TableView footer', () => {
  const props = { fields, rows, selection: new Set<string>(), onSelectionChange: vi.fn(), onOpenRecord: vi.fn(), onPatch: vi.fn(), ariaLabel: 'Deals', setState: vi.fn() };

  it('renders aggregates in a footer row under their columns', () => {
    const state = initialState(view, fields, null);
    state.fields = state.fields.map((vf) => (vf.fieldId === 'id-employees' ? { ...vf, aggregateOp: 'sum' } : vf));
    renderApp(<TableView {...props} state={state} renderFooter={(field, op) => <span data-testid="foot">{op}:{field.apiName}</span>} />, { msgs });
    const footer = document.querySelector('[data-slot="footer"]')!;
    expect(footer).toBeTruthy();
    expect(within(footer.querySelector('[data-footer-for="id-employees"]') as HTMLElement).getByTestId('foot')).toHaveTextContent('sum:employees');
  });

  it('has no footer row when no column has an aggregate', () => {
    renderApp(<TableView {...props} state={initialState(view, fields, null)} renderFooter={() => null} />, { msgs });
    expect(document.querySelector('[data-slot="footer"]')).toBeNull();
  });
});

describe('ViewSwitcher sharing', () => {
  it('opens the sharing dialog and saves the picked audience', async () => {
    let body: unknown;
    server.use(
      noRefresh,
      http.get('/api/v1/roles', () => HttpResponse.json({ data: [{ id: 'sales', label: 'Sales' }] })),
      http.get('/api/v1/teams', () => HttpResponse.json({ data: [] })),
      http.get('/api/v1/programmes', () => HttpResponse.json({ data: [] })),
      http.patch('/api/v1/views/v', async ({ request }) => { body = await request.json(); return HttpResponse.json({ data: view }); }),
      http.get('/api/v1/views', () => HttpResponse.json({ data: [view], pageInfo: { endCursor: null, hasNextPage: false } })),
    );
    renderApp(<ViewSwitcher object="deal" objectId="o" views={[view]} currentId="v" fields={fields} canShare onSelect={vi.fn()} />, { msgs });
    await userEvent.click(screen.getByRole('button', { name: 'Options for view All' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: /Share with roles/ }));
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Sales' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(body).toEqual({ visibility: 'SHARED', sharedWith: { roles: ['sales'], teams: [], programmes: [] } }));
  });
});
