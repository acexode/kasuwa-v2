import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { AlertDialog, Banner, Button, Checkbox, DataGrid, Field, Input, OfflineBar, Pagination, SegmentedControl, Select, SplitButton, Stat, StatusChip, Stepper, Switch, Tabs, Tag, Tooltip, TooltipProvider } from '../index';

function Seg() {
  const [v, setV] = useState('a');
  return <SegmentedControl aria-label="Mode" value={v} onValueChange={setV} options={[{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }]} />;
}

describe('patterns', () => {
  it('SegmentedControl moves with arrow keys', async () => {
    render(<Seg />);
    screen.getByRole('radio', { name: 'A' }).focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(screen.getByRole('radio', { name: 'B' })).toHaveAttribute('aria-checked', 'true');
  });

  it('Pagination pages and disables the ends', async () => {
    const fn = vi.fn();
    render(<Pagination page={1} pageCount={5} onPageChange={fn} />);
    expect(screen.getByRole('button', { name: 'Previous page' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(fn).toHaveBeenCalledWith(2);
    expect(screen.getByRole('button', { name: '1' })).toHaveAttribute('aria-current', 'page');
  });

  it('Stepper marks the current step', () => {
    render(<Stepper steps={['One', 'Two', 'Three']} current={1} />);
    expect(screen.getByText('Two').closest('li')).toHaveAttribute('aria-current', 'step');
  });

  it('destructive variants: danger is outline, AlertDialog confirm gets the fill', () => {
    render(<><Button variant="danger">Delete</Button><AlertDialog open onOpenChange={() => {}} title="Sure?" confirmLabel="Delete forever" confirmVariant="danger" onConfirm={() => {}} /></>);
    expect(screen.getByRole('button', { name: 'Delete', hidden: true }).className).not.toContain('bg-danger');
    expect(screen.getByRole('button', { name: 'Delete forever' }).className).toContain('bg-danger');
  });
});

// Render-in-both-themes check (no Storybook): every kit component mounts under light and dark scopes.
describe.each(['light', 'dark'] as const)('component gallery in %s theme', (theme) => {
  it('renders', () => {
    document.documentElement.dataset.theme = theme;
    render(
      <TooltipProvider>
        <div data-theme={theme}>
          <Button variant="primary">P</Button><Button>S</Button><Button variant="tertiary">T</Button><Button variant="danger">D</Button>
          <SplitButton>Create</SplitButton>
          <Field label="Name">{(id) => <Input id={id} />}</Field>
          <Select value="a" options={[{ value: 'a', label: 'A' }]} />
          <Checkbox label="c" /><Switch label="s" />
          <Tag color="green">ok</Tag><StatusChip tone="available">Available</StatusChip>
          <Stat label="Pipeline" value="₦48.2m" delta="+4%" tone="positive" />
          <Banner tone="warning" title="Heads up" />
          <Tabs items={[{ value: 'x', label: 'X', content: 'content' }]} />
          <Tooltip content="tip"><button type="button">hover</button></Tooltip>
          <OfflineBar>Offline</OfflineBar>
          <DataGrid rows={[{ id: '1' }]} getRowId={(r) => r.id} columns={[{ id: 'a', header: 'A', cell: () => 'cell' }]} aria-label="grid" />
        </div>
      </TooltipProvider>,
    );
    expect(screen.getByText('Heads up')).toBeInTheDocument();
    delete document.documentElement.dataset.theme;
  });
});
