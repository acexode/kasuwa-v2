import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { loadFolded, resetRailLayout, resolveRailCollapsed } from '@/navigation/shell-prefs';
import { renderApp } from '@/test/render';
import { setNavSource, type NavItem } from './registry/nav';
import { ShortcutTip } from './shortcut-tip';
import { RailNav } from './sidebar';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/acme/calls', useParams: () => ({}) };
});

const mk = (id: string, over: Partial<NavItem> = {}): NavItem => ({ id, label: id.toUpperCase(), href: (t) => `/${t}/${id}`, section: 'main', order: 1, ...over });

beforeEach(() => {
  localStorage.clear();
  act(() => resetRailLayout());
  loadFolded();
  act(() =>
    setNavSource('test', [
      mk('home', { label: 'Today', match: 'exact' }),
      mk('inbox', { label: 'Conversations', badge: 7, attention: true }),
      mk('calls', { label: 'Calls' }),
      mk('qa', { label: 'QA', badge: 2 }),
      mk('quotes', { label: 'Quotes' }),
    ]),
  );
});
afterEach(() => act(() => setNavSource('test', [])));

describe('rail', () => {
  it('groups items under hubs, shows counts, and marks the current page', () => {
    renderApp(<RailNav tenant="acme" />);
    expect(screen.getByRole('navigation', { name: 'Pinned' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Contact centre' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Sales' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Calls' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: /Conversations/ })).toHaveTextContent('7');
    expect(screen.getByRole('link', { name: /QA/ })).toHaveTextContent('2');
  });

  it('folds a hub and unfolds it again', async () => {
    renderApp(<RailNav tenant="acme" />);
    await userEvent.click(screen.getByRole('button', { name: /Contact centre: collapse/ }));
    expect(screen.queryByRole('link', { name: 'Calls' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Contact centre: expand/ })).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(screen.getByRole('button', { name: /Contact centre: expand/ }));
    expect(screen.getByRole('link', { name: 'Calls' })).toBeInTheDocument();
  });

  it('collapsed rail shows icons only, named for assistive tech', () => {
    renderApp(<RailNav tenant="acme" collapsed />);
    expect(screen.getByRole('link', { name: 'Calls' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /collapse/ })).not.toBeInTheDocument();
  });
});

describe('rail width', () => {
  it('starts collapsed under 1280px unless a choice was made', () => {
    expect(resolveRailCollapsed(null, 1100)).toBe(true);
    expect(resolveRailCollapsed(null, 1440)).toBe(false);
    expect(resolveRailCollapsed(false, 1100)).toBe(false);
    expect(resolveRailCollapsed(true, 1440)).toBe(true);
  });
});

describe('first-time tip', () => {
  it('shows once, and stays gone after "Got it"', async () => {
    const { unmount } = renderApp(<ShortcutTip delayMs={0} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Got it' }));
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    unmount();
    renderApp(<ShortcutTip delayMs={0} />);
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });
});
