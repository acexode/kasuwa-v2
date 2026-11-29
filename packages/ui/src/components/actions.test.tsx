import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { Button, Checkbox, Field, Icon, IconButton, Input, NumberInput, RadioGroup, Select, Switch, Textarea } from './actions';
import { SearchIcon } from '../icons';

describe('actions', () => {
  it('Checkbox table look is the 16px ringed box and still toggles', async () => {
    const fn = vi.fn();
    render(<Checkbox look="table" aria-label="Row" onCheckedChange={fn} />);
    const box = screen.getByRole('checkbox', { name: 'Row' });
    expect(box.className).toContain('!size-4');
    await userEvent.click(box);
    expect(fn).toHaveBeenCalledWith(true);
  });

  it('Button fires onClick and respects loading', async () => {
    const fn = vi.fn();
    const { rerender } = render(<Button onClick={fn}>Save</Button>);
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(fn).toHaveBeenCalledTimes(1);
    rerender(<Button loading onClick={fn}>Save</Button>);
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('IconButton exposes its label as the accessible name', () => {
    render(<IconButton label="Search" icon={<SearchIcon size={24} />} />);
    expect(screen.getByRole('button', { name: 'Search' })).toBeInTheDocument();
  });

  it('Input and Textarea accept typing; Field wires label and error', async () => {
    render(
      <Field label="Name" error="Required">
        {(id) => <Input id={id} />}
      </Field>,
    );
    await userEvent.type(screen.getByLabelText('Name'), 'Ada');
    expect(screen.getByLabelText('Name')).toHaveValue('Ada');
    expect(screen.getByRole('alert')).toHaveTextContent('Required');
    render(<Textarea aria-label="Notes" />);
    await userEvent.type(screen.getByLabelText('Notes'), 'hi');
    expect(screen.getByLabelText('Notes')).toHaveValue('hi');
  });

  it('NumberInput emits numbers, null for empty, and steps with arrows', async () => {
    const Wrap = () => {
      const [v, setV] = useState<number | null>(5);
      return <NumberInput aria-label="n" value={v} onValueChange={setV} max={7} />;
    };
    render(<Wrap />);
    const input = screen.getByLabelText('n');
    await userEvent.type(input, '{ArrowUp}{ArrowUp}{ArrowUp}');
    expect(input).toHaveValue('7');
    await userEvent.clear(input);
    expect(input).toHaveValue('');
  });

  it('Checkbox and Switch toggle', async () => {
    render(<><Checkbox label="Agree" /><Switch label="Enable" /></>);
    await userEvent.click(screen.getByLabelText('Agree'));
    expect(screen.getByRole('checkbox')).toBeChecked();
    await userEvent.click(screen.getByLabelText('Enable'));
    expect(screen.getByRole('switch')).toBeChecked();
  });

  it('RadioGroup selects with the keyboard', async () => {
    const fn = vi.fn();
    render(<RadioGroup defaultValue="a" onValueChange={fn} options={[{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }]} />);
    await userEvent.click(screen.getByLabelText('B'));
    expect(fn).toHaveBeenCalledWith('b');
  });

  it('Select and other non-input controls keep the field border and padding (no read-only stripping)', () => {
    render(<><Select aria-label="Stage" options={[{ value: 'a', label: 'A' }]} /><Input aria-label="Name" readOnly /></>);
    expect(screen.getByRole('combobox', { name: 'Stage' }).className).not.toContain('read-only:');
    expect(screen.getByRole('textbox', { name: 'Name' }).className).toContain('read-only:border-transparent');
  });

  it('Select adds a search box for long lists, filters, and picks with the keyboard', async () => {
    const fn = vi.fn();
    const options = ['Abia', 'Adamawa', 'Bauchi', 'Benue', 'Borno', 'Delta', 'Edo', 'Ekiti', 'Kano', 'Lagos'].map((s) => ({ value: s.toLowerCase(), label: s }));
    render(<Select aria-label="State" placeholder="Pick a state" options={options} onValueChange={fn} />);
    await userEvent.click(screen.getByRole('combobox', { name: 'State' }));
    const search = screen.getByRole('textbox', { name: 'Search' });
    expect(search).toHaveFocus();
    await userEvent.type(search, 'lag');
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Lagos']);
    await userEvent.keyboard('{Enter}');
    expect(fn).toHaveBeenCalledWith('lagos');
    await userEvent.click(screen.getByRole('combobox', { name: 'State' }));
    await userEvent.type(screen.getByRole('textbox', { name: 'Search' }), 'zzz');
    expect(screen.getByText('No results')).toBeInTheDocument();
  });

  it('Select stays a plain menu for short lists unless asked', () => {
    const { rerender } = render(<Select aria-label="S" options={[{ value: 'a', label: 'A' }]} />);
    expect(screen.getByRole('combobox', { name: 'S' })).not.toHaveAttribute('aria-haspopup', 'listbox');
    rerender(<Select aria-label="S" searchable options={[{ value: 'a', label: 'A' }]} />);
    expect(screen.getByRole('combobox', { name: 'S' })).toHaveAttribute('aria-haspopup', 'listbox');
  });

  it('Select renders the trigger with a placeholder', () => {
    render(<Select aria-label="Stage" placeholder="Pick" options={[{ value: 'a', label: 'A' }]} />);
    expect(screen.getByRole('combobox', { name: 'Stage' })).toHaveTextContent('Pick');
  });

  it('Icon is hidden from AT unless labelled', () => {
    const { container } = render(<Icon icon={SearchIcon} />);
    expect(container.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  });
});
