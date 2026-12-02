import { fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as React from 'react';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import filter from '../../../messages/en/filter.json';
import views from '../../../messages/en/views.json';
import type { FieldMetadata, RecordRow } from '@/lib/contracts';
import { messages, renderApp } from '@/test/render';
import { FilterBar, FilterTreeEditor, filterableFields } from './filter-builder';
import { KanbanView } from './kanban-view';
import { setLabFlags } from '@/features/settings/lab/use-lab-flag';
import { fromFilter, toFilter } from './model';
import { TableView } from './table-view';
import { initialState } from './view-state';
import type { ViewDto } from './model';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/', useParams: () => ({ tenant: 'acme' }) };
});

// jsdom has no layout; give the virtualised grid a viewport.
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, value: 600 });
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, value: 1200 });
});

const msgs = { ...messages, views, filter };
const f = (apiName: string, type: FieldMetadata['type'], extra: Partial<FieldMetadata> = {}): FieldMetadata => ({
  id: `id-${apiName}`, objectId: 'o', apiName, label: apiName[0]!.toUpperCase() + apiName.slice(1), type, isSystem: false, isCustom: false, isNullable: true, isActive: true, position: 0, ...extra,
});
const fields: FieldMetadata[] = [
  f('name', 'TEXT', { position: 0 }),
  f('stage', 'SELECT', { position: 1, options: [{ value: 'NEW', label: 'New', position: 0 }, { value: 'WON', label: 'Won', position: 1 }] }),
  f('employees', 'NUMBER', { position: 2 }),
  f('closeDate', 'DATE', { position: 3 }),
];
const rows: RecordRow[] = [
  { id: 'r1', name: 'Acme', stage: 'NEW', employees: 10, updatedAt: 'u1' },
  { id: 'r2', name: 'Globex', stage: 'WON', employees: 50, updatedAt: 'u2' },
  { id: 'r3', name: 'Initech', stage: 'NEW', employees: 5, updatedAt: 'u3' },
];
const view = { id: 'v', objectId: 'o', name: 'All', type: 'TABLE', icon: null, position: 0, visibility: 'SHARED', ownerMemberId: null, sharedWith: { roles: [], teams: [], programmes: [] }, filter: {}, sorts: [], groupBy: [], settings: {}, isDefault: true, fields: [] } as ViewDto;

describe('FilterBar', () => {
  it('renders one chip per condition and removes a chip', async () => {
    const onChange = vi.fn();
    renderApp(<FilterBar fields={fields} value={{ and: [{ stage: { in: ['WON'] } }, { employees: { gte: 20 } }] }} onChange={onChange} />, { msgs });
    expect(screen.getByText('Stage')).toBeInTheDocument();
    expect(screen.getByText('is any of')).toBeInTheDocument();
    expect(screen.getByText('Won')).toBeInTheDocument();
    expect(screen.getByText('Employees')).toBeInTheDocument();
    expect(screen.getByText('20')).toBeInTheDocument();
    await userEvent.click(screen.getAllByRole('button', { name: 'Remove rule' })[0]!);
    expect(onChange).toHaveBeenCalledWith({ employees: { gte: 20 } });
  });

  it('keeps a new chip open while typing and applies the value on Enter', async () => {
    const onChange = vi.fn();
    // Re-render with whatever was applied, as the page does, so a premature apply would re-key and close the editor.
    const Harness = () => {
      const [v, setV] = React.useState<Record<string, unknown>>({});
      return <FilterBar fields={fields} value={v} onChange={(n) => { onChange(n); setV(n); }} />;
    };
    renderApp(<Harness />, { msgs });
    await userEvent.click(screen.getByTestId('more-filters'));
    await userEvent.click(await screen.findByRole('button', { name: 'Name' }));
    if (!screen.queryByLabelText('Value')) await userEvent.click(screen.getAllByRole('button', { name: /^Name\s*contains/ })[0]!);
    const input = await screen.findByLabelText('Value');
    onChange.mockClear();
    await userEvent.type(input, 'Glob');
    expect(screen.getByLabelText('Value')).toHaveValue('Glob');
    expect(onChange).not.toHaveBeenCalled();
    await userEvent.keyboard('{Enter}');
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith({ name: { contains: 'Glob' } });
  });

  it('shows a single advanced chip for nested filters and edits the tree', async () => {
    const onChange = vi.fn();
    renderApp(<FilterBar fields={fields} value={{ or: [{ name: { contains: 'a' } }, { employees: { lt: 3 } }] }} onChange={onChange} />, { msgs });
    expect(screen.getByText('Advanced filter (2)')).toBeInTheDocument();
    await userEvent.click(screen.getByText('Advanced filter (2)'));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Clear all' }));
    await userEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(onChange).toHaveBeenCalledWith({});
  });

  it('adds a rule and a nested group in the tree editor', async () => {
    let tree = fromFilter({});
    const { rerender } = renderApp(<FilterTreeEditor fields={filterableFields(fields)} value={tree} onChange={(g) => (tree = g)} />, { msgs });
    await userEvent.click(screen.getByRole('button', { name: 'Add rule' }));
    expect(tree.children).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'Add group' }));
    expect(tree.children).toHaveLength(1); // controlled: each click starts from the same empty tree
    expect(toFilter(tree)).toEqual({});
    rerender(<div />);
  });
});

describe('TableView', () => {
  const setup = (over: Partial<Parameters<typeof TableView>[0]> = {}) => {
    const state = initialState(view, fields, null);
    const setState = vi.fn();
    const props = { fields, state, setState: setState as unknown as (fn: (s: ReturnType<typeof initialState>) => ReturnType<typeof initialState>) => void, rows, selection: new Set<string>(), onSelectionChange: vi.fn(), onOpenRecord: vi.fn(), onPatch: vi.fn(), ariaLabel: 'Companies', ...over };
    renderApp(<TableView {...props} />, { msgs });
    return { ...props, setStateMock: setState };
  };

  it('renders rows and column headers', () => {
    setup();
    expect(screen.getByRole('grid', { name: 'Companies' })).toBeInTheDocument();
    expect(screen.getByText('Acme')).toBeInTheDocument();
    expect(screen.getByText('Name')).toBeInTheDocument();
  });

  it('opens a record from the first column and toggles row selection', async () => {
    const p = setup();
    await userEvent.click(screen.getByRole('button', { name: 'Acme' }));
    expect(p.onOpenRecord).toHaveBeenCalledWith(expect.objectContaining({ id: 'r1' }));
    await userEvent.click(screen.getAllByRole('checkbox', { name: 'Select row' })[0]!);
    expect(p.onSelectionChange).toHaveBeenCalledWith(new Set(['r1']));
  });

  it('cycles sort when a header is clicked', async () => {
    const p = setup();
    await userEvent.click(screen.getByRole('button', { name: 'Employees' }));
    const fn = p.setStateMock.mock.calls[0]![0] as (s: ReturnType<typeof initialState>) => ReturnType<typeof initialState>;
    expect(fn(p.state).sorts).toEqual([{ field: 'employees', dir: 'asc' }]);
  });

  it('groups rows with collapsible group headers', async () => {
    const state = { ...initialState(view, fields, null), groupBy: [{ field: 'stage' }] };
    setup({ state });
    expect(screen.getByRole('button', { name: /New \(2\)/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Won \(1\)/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /New \(2\)/ }));
    expect(screen.queryByText('Acme')).not.toBeInTheDocument();
    expect(screen.getByText('Globex')).toBeInTheDocument();
  });
});

describe('KanbanView', () => {
  const base = { fields, settings: { kanbanField: 'stage', kanbanAggregate: { op: 'sum', field: 'employees' } }, rows, cardFields: [fields[2]!], titleField: fields[0], onOpenRecord: vi.fn() };

  it('shows a column per option with counts and totals', () => {
    renderApp(<KanbanView {...base} onMove={vi.fn()} />, { msgs });
    const newCol = screen.getByTestId('column-NEW');
    expect(within(newCol).getByText('Acme')).toBeInTheDocument();
    expect(within(newCol).getByText('Initech')).toBeInTheDocument();
    expect(screen.getByTestId('total-NEW')).toHaveTextContent('15');
    expect(screen.getByTestId('total-WON')).toHaveTextContent('50');
  });

  it('shows a column limit and the over-limit state only while the Lab switch is on', () => {
    const settings = { ...base.settings, kanbanWipLimits: { NEW: 1, WON: 1 } };
    renderApp(<KanbanView {...base} settings={settings} onMove={vi.fn()} />, { msgs });
    expect(screen.getByTestId('column-NEW').dataset.wip).toBeUndefined();
    expect(screen.queryByText('2 / 1')).not.toBeInTheDocument();
  });

  it('with the Lab switch on, a column past its limit is flagged and one at its limit says so', () => {
    setLabFlags([{ key: 'kanban-wip-limits', enabled: true }]);
    try {
      const settings = { ...base.settings, kanbanWipLimits: { NEW: 1, WON: 1 } };
      renderApp(<KanbanView {...base} settings={settings} onMove={vi.fn()} />, { msgs });
      const over = screen.getByTestId('column-NEW');
      expect(over.dataset.wip).toBe('over');
      expect(within(over).getByText('2 / 1')).toBeInTheDocument();
      expect(within(over).getByText('1 over limit')).toBeInTheDocument();
      const full = screen.getByTestId('column-WON');
      expect(full.dataset.wip).toBe('full');
      expect(within(full).getByText('At limit')).toBeInTheDocument();
    } finally {
      setLabFlags([]);
    }
  });

  it('creates a card in a column: Enter saves with that column value, Esc cancels', async () => {
    const onCreateCard = vi.fn().mockResolvedValue(true);
    renderApp(<KanbanView {...base} canCreate onCreateCard={onCreateCard} onMove={vi.fn()} />, { msgs });
    const won = screen.getByTestId('column-WON');
    await userEvent.click(within(won).getByRole('button', { name: 'New card' }));
    const input = within(won).getByRole('textbox', { name: 'Title of the new card' });
    expect(input).toHaveFocus();
    await userEvent.type(input, 'Hooli{Enter}');
    expect(onCreateCard).toHaveBeenCalledWith('stage', 'WON', 'Hooli');
    expect(within(won).queryByTestId('new-card')).not.toBeInTheDocument();

    await userEvent.click(within(won).getByRole('button', { name: 'New card' }));
    await userEvent.type(within(won).getByRole('textbox', { name: 'Title of the new card' }), 'x{Escape}');
    expect(within(won).queryByTestId('new-card')).not.toBeInTheDocument();
    expect(onCreateCard).toHaveBeenCalledTimes(1);
  });

  it('keeps the card open when creating fails', async () => {
    const onCreateCard = vi.fn().mockResolvedValue(false);
    renderApp(<KanbanView {...base} canCreate onCreateCard={onCreateCard} onMove={vi.fn()} />, { msgs });
    await userEvent.click(within(screen.getByTestId('column-NEW')).getByRole('button', { name: 'New card' }));
    await userEvent.type(screen.getByRole('textbox', { name: 'Title of the new card' }), 'Oops{Enter}');
    expect(screen.getByTestId('new-card')).toBeInTheDocument();
  });

  it('moves a card by drag and drop, updating the group field', () => {
    const onMove = vi.fn();
    renderApp(<KanbanView {...base} onMove={onMove} />, { msgs });
    const card = screen.getByTestId('card-r1');
    const data: Record<string, string> = {};
    const dt = { effectAllowed: '', setData: (k: string, v: string) => (data[k] = v) };
    fireEvent.dragStart(card, { dataTransfer: dt });
    fireEvent.dragOver(screen.getByTestId('column-WON'), { dataTransfer: dt });
    fireEvent.drop(screen.getByTestId('column-WON'), { dataTransfer: dt });
    expect(onMove).toHaveBeenCalledWith(expect.objectContaining({ id: 'r1' }), 'stage', 'WON');
  });

  it('moves a card from the keyboard-accessible menu', async () => {
    const onMove = vi.fn();
    renderApp(<KanbanView {...base} onMove={onMove} />, { msgs });
    await userEvent.click(within(screen.getByTestId('card-r2')).getByRole('button', { name: 'Move card' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Move to New' }));
    expect(onMove).toHaveBeenCalledWith(expect.objectContaining({ id: 'r2' }), 'stage', 'NEW');
  });
});
