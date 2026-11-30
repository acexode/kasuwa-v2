import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Calendar, DatePicker, DateTimePicker, fromYmd, toYmd } from './datetime';

describe('datetime', () => {
  it('ymd helpers round-trip', () => {
    expect(toYmd(fromYmd('2026-03-09'))).toBe('2026-03-09');
  });

  it('Calendar selects a day and starts weeks on the configured day', async () => {
    const fn = vi.fn();
    render(<Calendar value="2026-03-10" onSelect={fn} weekStartsOn={1} locale="en" />);
    const headers = screen.getAllByRole('columnheader').map((h) => h.textContent);
    expect(headers[0]).toMatch(/Mon/);
    await userEvent.click(screen.getAllByRole('gridcell').find((c) => c.textContent === '15' && !c.className.includes('text-fg-subtle'))!);
    expect(fn).toHaveBeenCalledWith('2026-03-15');
  });

  it('Calendar arrow keys move focus', async () => {
    render(<Calendar value="2026-03-10" onSelect={() => {}} />);
    screen.getByRole('gridcell', { selected: true }).focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(screen.getByLabelText(/Mar 11 2026/)).toHaveFocus();
  });

  it('DatePicker opens, picks and displays', async () => {
    const fn = vi.fn();
    render(<DatePicker value={null} onValueChange={fn} />);
    await userEvent.click(screen.getByRole('button', { name: /Pick a date/ }));
    await userEvent.click(screen.getAllByRole('gridcell')[10]!);
    expect(fn).toHaveBeenCalledWith(expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/));
  });

  it('DateTimePicker emits an ISO instant combining day and time', async () => {
    const fn = vi.fn();
    render(<DateTimePicker value="2026-03-10T09:00:00.000Z" onValueChange={fn} />);
    await userEvent.click(screen.getByRole('button'));
    await userEvent.click(screen.getAllByRole('gridcell').find((c) => c.textContent === '20' && !c.className.includes('text-fg-subtle'))!);
    expect(fn).toHaveBeenCalledWith(expect.stringMatching(/^2026-03-20T/));
  });
});
