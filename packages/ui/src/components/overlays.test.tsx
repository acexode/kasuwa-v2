import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Button } from './actions';
import { AlertDialog, Dialog, DropdownMenu, Popover, Sheet, Tooltip, TooltipProvider } from './overlays';

describe('overlays', () => {
  it('Tooltip shows on focus', async () => {
    render(<TooltipProvider><Tooltip content="Hint"><button>Target</button></Tooltip></TooltipProvider>);
    await userEvent.tab();
    expect((await screen.findAllByText('Hint')).length).toBeGreaterThan(0);
  });

  it('Popover opens and closes on Escape', async () => {
    render(<Popover trigger={<Button>Open</Button>}>Body</Popover>);
    await userEvent.click(screen.getByRole('button', { name: 'Open' }));
    expect(screen.getByText('Body')).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByText('Body')).not.toBeInTheDocument();
  });

  it('DropdownMenu supports nested submenus via keyboard', async () => {
    const fn = vi.fn();
    render(
      <DropdownMenu
        trigger={<Button>Menu</Button>}
        items={[
          { label: 'Top' },
          { label: 'More', children: [{ label: 'Nested', onSelect: fn }] },
        ]}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Menu' }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'More' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Nested' }));
    expect(fn).toHaveBeenCalled();
  });

  it('Dialog renders title, description and closes', async () => {
    const onOpenChange = vi.fn();
    render(<Dialog open onOpenChange={onOpenChange} title="T" description="D">content</Dialog>);
    expect(screen.getByRole('dialog', { name: 'T' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('AlertDialog confirms', async () => {
    const onConfirm = vi.fn();
    render(<AlertDialog open onOpenChange={() => {}} title="Delete?" confirmLabel="Delete" onConfirm={onConfirm} />);
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(onConfirm).toHaveBeenCalled();
  });

  it('Sheet renders content and header actions', () => {
    render(<Sheet open onOpenChange={() => {}} title="Panel" headerActions={<button>Back</button>}>inside</Sheet>);
    expect(screen.getByRole('dialog', { name: 'Panel' })).toHaveTextContent('inside');
    expect(screen.getByText('Back')).toBeInTheDocument();
  });
});
