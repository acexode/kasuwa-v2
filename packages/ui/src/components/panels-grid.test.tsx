import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DataGrid, type GridColumn } from './data-grid';
import { ResizablePanels } from './panels';

// jsdom has no layout; give the virtualiser a viewport.
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, value: 400 });
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, value: 800 });
});

describe('ResizablePanels', () => {
  it('resizes with arrow keys', async () => {
    render(<ResizablePanels panels={['A', 'B']} defaultSizes={[50, 50]} />);
    const sep = screen.getByRole('separator');
    sep.focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(sep).toHaveAttribute('aria-valuenow', '52');
  });
});

type Row = { id: string; name: string; amount: number };
const rows: Row[] = Array.from({ length: 500 }, (_, i) => ({ id: `r${i}`, name: `Name ${i}`, amount: i }));
const columns: GridColumn<Row>[] = [
  { id: 'name', header: 'Name', width: 150, cell: ({ row }) => row.name },
  { id: 'amount', header: 'Amount', width: 100, align: 'right', cell: ({ row }) => String(row.amount) },
  { id: 'id', header: 'Id', width: 100, cell: ({ row }) => row.id },
];

describe('DataGrid', () => {
  it('virtualises rows (renders far fewer than 500)', () => {
    render(<DataGrid aria-label="t" columns={columns} rows={rows} getRowId={(r) => r.id} />);
    const n = screen.getAllByRole('row').length;
    expect(n).toBeGreaterThan(5);
    expect(n).toBeLessThan(60);
    expect(screen.getAllByRole('columnheader')).toHaveLength(3);
  });

  it('keyboard navigation moves the active cell and Enter activates', async () => {
    const onActive = vi.fn();
    const onAct = vi.fn();
    render(<DataGrid aria-label="t" columns={columns} rows={rows} getRowId={(r) => r.id} onActiveCellChange={onActive} onCellActivate={onAct} />);
    screen.getByRole('grid').focus();
    await userEvent.keyboard('{ArrowDown}{ArrowRight}');
    expect(onActive).toHaveBeenLastCalledWith({ row: 1, col: 1 });
    await userEvent.keyboard('{Enter}');
    expect(onAct).toHaveBeenCalledWith({ row: 1, col: 1 }, rows[1], columns[1]);
  });

  it('renders the first column as sticky and shows empty slot', () => {
    const { rerender } = render(<DataGrid aria-label="t" columns={columns} rows={rows.slice(0, 2)} getRowId={(r) => r.id} />);
    expect(screen.getAllByRole('gridcell')[0]!.className).toContain('sticky');
    rerender(<DataGrid aria-label="t" columns={columns} rows={[]} getRowId={(r) => r.id} empty={<p>Nothing here</p>} />);
    expect(screen.getByText('Nothing here')).toBeInTheDocument();
  });

  it('fires onEndReached near the bottom', () => {
    const fn = vi.fn();
    render(<DataGrid aria-label="t" columns={columns} rows={rows.slice(0, 10)} getRowId={(r) => r.id} onEndReached={fn} />);
    expect(fn).toHaveBeenCalled();
  });

  it('column resize via keyboard reports new width', async () => {
    const fn = vi.fn();
    render(<DataGrid aria-label="t" columns={columns} rows={rows.slice(0, 2)} getRowId={(r) => r.id} onColumnResize={fn} />);
    const handle = screen.getByLabelText('Resize name');
    handle.focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(fn).toHaveBeenCalledWith('name', 160);
  });
});

describe('DataGrid footer slot', () => {
  it('renders each column footer under its own column and counts the row', () => {
    const cols: GridColumn<Row>[] = [
      { id: 'name', header: 'Name', width: 150, cell: ({ row }) => row.name, footer: 'Total' },
      { id: 'amount', header: 'Amount', width: 100, align: 'right', cell: ({ row }) => String(row.amount), footer: <b>999</b> },
      { id: 'id', header: 'Id', width: 100, cell: ({ row }) => row.id },
    ];
    render(<DataGrid aria-label="t" columns={cols} rows={rows.slice(0, 3)} getRowId={(r) => r.id} showFooter />);
    const footer = document.querySelector('[data-slot="footer"]')!;
    expect(footer).toBeTruthy();
    expect(footer.querySelector('[data-footer-for="amount"]')).toHaveTextContent('999');
    expect(footer.querySelectorAll('[role="gridcell"]')).toHaveLength(3);
    expect(screen.getByRole('grid')).toHaveAttribute('aria-rowcount', '5');
  });

  it('renders no footer by default', () => {
    render(<DataGrid aria-label="t" columns={columns} rows={rows.slice(0, 3)} getRowId={(r) => r.id} />);
    expect(document.querySelector('[data-slot="footer"]')).toBeNull();
  });
});
