import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/api';
import { renderApp } from '@/test/render';
import { LoadError } from './load-error';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/', useParams: () => ({ tenant: 'acme' }) };
});

describe('LoadError', () => {
  it('never shows the raw server message and offers Try again', async () => {
    const retry = vi.fn();
    renderApp(<LoadError error={new Error('ECONNREFUSED 10.0.0.4:5432')} onRetry={retry} />);
    expect(screen.queryByText(/ECONNREFUSED/)).toBeNull();
    expect(screen.getByRole('alert')).toHaveTextContent('This didn’t load');
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalled();
  });

  it('reads a 404 as missing and a 403 as access, with no retry', () => {
    const { unmount } = renderApp(<LoadError error={new ApiError({ status: 404, title: 'Not found', type: 't' })} onRetry={vi.fn()} variant="page" />);
    expect(screen.getByText('We can’t find that')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    unmount();
    renderApp(<LoadError error={new ApiError({ status: 403, title: 'Forbidden', type: 't' })} />);
    expect(screen.getByText('You don’t have access to this')).toBeInTheDocument();
  });
});
