import { act, render, screen } from '@testing-library/react';
import { Banner, EmptyState, ProgressBar, Skeleton, Spinner, toast, Toaster } from './feedback';

describe('feedback', () => {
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
