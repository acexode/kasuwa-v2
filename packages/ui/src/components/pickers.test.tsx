import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { fuzzyScore } from '../lib/fuzzy';
import { ColorPicker, Combobox, IconPicker, MultiSelect } from './pickers';

const options = [
  { value: 'lagos', label: 'Lagos' },
  { value: 'abuja', label: 'Abuja' },
  { value: 'kano', label: 'Kano' },
];

describe('fuzzy', () => {
  it('matches subsequences and ranks prefix/word-start higher', () => {
    expect(fuzzyScore('lgs', 'Lagos')).toBeGreaterThan(0);
    expect(fuzzyScore('xyz', 'Lagos')).toBe(0);
    expect(fuzzyScore('la', 'Lagos')).toBeGreaterThan(fuzzyScore('la', 'Atlanta'));
    expect(fuzzyScore('cafe', 'Café')).toBeGreaterThan(0);
  });
});

describe('Combobox / MultiSelect', () => {
  it('filters by typing and selects with Enter', async () => {
    const Wrap = () => {
      const [v, setV] = useState<string | null>(null);
      return <><Combobox aria-label="City" options={options} value={v} onValueChange={setV} /><output>{v}</output></>;
    };
    render(<Wrap />);
    await userEvent.type(screen.getByRole('combobox', { name: 'City' }), 'kan{Enter}');
    expect(screen.getByRole('status')).toHaveTextContent('kano');
  });

  it('shows empty text when nothing matches', async () => {
    render(<Combobox aria-label="City" options={options} value={null} onValueChange={() => {}} emptyText="None" />);
    await userEvent.type(screen.getByRole('combobox'), 'zzz');
    expect(screen.getByText('None')).toBeInTheDocument();
  });

  it('MultiSelect adds tags and Backspace removes the last', async () => {
    const Wrap = () => {
      const [v, setV] = useState<string[]>([]);
      return <MultiSelect aria-label="Cities" options={options} value={v} onValueChange={setV} />;
    };
    render(<Wrap />);
    const input = screen.getByRole('combobox');
    await userEvent.type(input, 'lag{Enter}');
    await userEvent.type(input, 'abu{Enter}');
    const tagText = () => [...document.querySelectorAll('span.h-5')].map((e) => e.textContent);
    expect(tagText()).toEqual(['Lagos', 'Abuja']);
    await userEvent.type(input, '{Backspace}');
    expect(tagText()).toEqual(['Lagos']);
  });
});

describe('ColorPicker / IconPicker', () => {
  it('ColorPicker reports the chosen colour', async () => {
    const fn = vi.fn();
    render(<ColorPicker value="gray" onValueChange={fn} />);
    await userEvent.click(screen.getByRole('radio', { name: 'teal' }));
    expect(fn).toHaveBeenCalledWith('teal');
  });

  it('IconPicker filters and selects', async () => {
    const fn = vi.fn();
    render(<IconPicker onValueChange={fn} trigger={<button>Icon</button>} />);
    await userEvent.click(screen.getByRole('button', { name: 'Icon' }));
    await userEvent.type(screen.getByLabelText('Search icons'), 'mail');
    await userEvent.click(screen.getByRole('option', { name: 'mail' }));
    expect(fn).toHaveBeenCalledWith('mail');
  });
});
