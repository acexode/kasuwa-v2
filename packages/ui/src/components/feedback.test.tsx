import { act, fireEvent, render, screen } from '@testing-library/react';
import { dismissToast } from './feedback';
import { KbdChip } from './display';
import { Banner, EmptyState, ProgressBar, Skeleton, Spinner, toast, Toaster } from './feedback';

describe('feedback', () => {
  it('undo toast stays 6 s by default and its action fires', () => {
    vi.useFakeTimers();
    try {
      const undo = vi.fn();
      render(<Toaster />);
      let id = 0;
      act(() => { id = toast({ title: 'Deal deleted', action: { label: 'Undo', onClick: undo } }); });
      act(() => { vi.advanceTimersByTime(5500); });
      expect(screen.getByText('Deal deleted')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
      expect(undo).toHaveBeenCalled();
      act(() => dismissToast(id));
      act(() => { vi.advanceTimersByTime(700); });
      expect(screen.queryByText('Deal deleted')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('stacks at most 3 toasts and collapses the rest into +N more', () => {
    const ids: number[] = [];
    render(<Toaster />);
    act(() => { for (const t of ['a', 'b', 'c', 'd', 'e']) ids.push(toast({ title: `T-${t}`, duration: 0 })); });
    expect(screen.queryByText('T-a')).toBeNull();
    expect(screen.getByText('T-e')).toBeInTheDocument();
    expect(screen.getByText('+2 more')).toBeInTheDocument();
    act(() => ids.forEach(dismissToast));
  });

  it('Skeleton uses the shared shimmer class (static under reduced motion in CSS)', () => {
    const { container } = render(<Skeleton />);
    expect(container.firstElementChild?.className).toContain('k-skeleton');
  });

  it('KbdChip keeps a 20 px cap for a single letter', () => {
    render(<KbdChip tone="onPrimary">C</KbdChip>);
    const k = document.querySelector('kbd')!;
    expect(k.className).toContain('min-w-5');
    expect(k.className).toContain('h-5');
  });

  it('toast() shows through Toaster', async () => {
    render(<Toaster />);
    act(() => void toast({ title: 'Saved', description: 'All good', variant: 'success' }));
    expect(await screen.findByText('Saved')).toBeInTheDocument();
    expect(screen.getByText('All good')).toBeInTheDocument();
  });

  it('Skeleton is aria-hidden; Spinner has status role', () => {
    const { container } = render(<><Skeleton className="w-10" /><Spinner /></>);
    expect(container.firstElementChild).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByRole('status', { name: 'Loading' })).toBeInTheDocument();
  });

  it('EmptyState renders title, description and action', () => {
    render(<EmptyState title="Nothing" description="Add one" action={<button>Add</button>} />);
    expect(screen.getByText('Nothing')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add' })).toBeInTheDocument();
  });

  it('Banner uses alert role for danger', () => {
    render(<Banner tone="danger" title="Oops">bad</Banner>);
    expect(screen.getByRole('alert')).toHaveTextContent('Oops');
  });

  it('ProgressBar exposes value', () => {
    render(<ProgressBar value={40} label="Upload" />);
    expect(screen.getByRole('progressbar', { name: 'Upload' })).toHaveAttribute('aria-valuenow', '40');
  });
});
