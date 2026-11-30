import { render, screen } from '@testing-library/react';
import { vi } from 'vitest';
import { TvShell } from './tv-shell';

const replace = vi.fn();
let authState: unknown;
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace }), usePathname: () => '/tv/acme/leaderboard' }));
vi.mock('@/lib/auth', () => ({ useAuth: () => ({ state: authState }) }));

const signedIn = (slugs: string[]) => ({ status: 'authenticated', me: { memberships: slugs.map((slug) => ({ slug })) } });

describe('TvShell', () => {
  beforeEach(() => replace.mockClear());

  it('shows the display to a member, with no app chrome', () => {
    authState = signedIn(['acme']);
    render(<TvShell tenant="acme"><p>board</p></TvShell>);
    expect(screen.getByText('board')).toBeInTheDocument();
    expect(screen.queryByRole('navigation')).toBeNull();
    expect(replace).not.toHaveBeenCalled();
  });

  it('sends a signed-out viewer to sign in and back', () => {
    authState = { status: 'anonymous' };
    render(<TvShell tenant="acme"><p>board</p></TvShell>);
    expect(screen.queryByText('board')).toBeNull();
    expect(replace).toHaveBeenCalledWith('/sign-in?next=%2Ftv%2Facme%2Fleaderboard');
  });

  it('moves a non-member to their own workspace', () => {
    authState = signedIn(['other']);
    render(<TvShell tenant="acme"><p>board</p></TvShell>);
    expect(screen.queryByText('board')).toBeNull();
    expect(replace).toHaveBeenCalledWith('/other');
  });
});
