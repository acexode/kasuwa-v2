import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { getRecent, pushRecent, setAgentState } from '@/navigation/shell-prefs';
import { server } from '@/test/msw';
import { renderApp } from '@/test/render';
import { AgentStateMenu, formatElapsed } from './agent-state';
import { ProgrammeBlock } from './programme-switcher';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/acme', useParams: () => ({}) };
});

beforeEach(() => {
  localStorage.clear();
  server.use(
    http.post('/api/v1/auth/refresh', () => new HttpResponse(null, { status: 401 })),
    http.get('/api/v1/programmes', () =>
      HttpResponse.json({ data: [
        { id: 'p1', name: 'Customer care', slug: 'care', isDefault: true, businessUnitId: 'b' },
        { id: 'p2', name: 'Card disputes', slug: 'cards', isDefault: false, businessUnitId: 'b' },
      ] }),
    ),
  );
});

describe('programme switcher', () => {
  it('shows the current programme and switches to another one', async () => {
    renderApp(<ProgrammeBlock tenant="acme" />);
    expect(await screen.findByText('Customer care')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Switch workspace or programme' }));
    const next = await screen.findByRole('menuitemradio', { name: /Card disputes/ });
    expect(screen.getByRole('menuitemradio', { name: /Customer care/ })).toHaveAttribute('aria-checked', 'true');
    await userEvent.click(next);
    await waitFor(() => expect(screen.getByText('Card disputes')).toBeInTheDocument());
    expect(localStorage.getItem('kasuwa.programme.acme')).toBe('"p2"');
  });
});

describe('agent state', () => {
  it('formats elapsed time', () => {
    expect(formatElapsed(3000)).toBe('0:03');
    expect(formatElapsed(221_000)).toBe('3:41');
    expect(formatElapsed(3_760_000)).toBe('1:02:40');
  });

  it('sets a state and a break reason from the menu', async () => {
    act(() => setAgentState('acme', 'offline'));
    renderApp(<AgentStateMenu tenant="acme" />);
    await userEvent.click(screen.getByRole('button', { name: /Agent state: Signed out of queues/ }));
    await userEvent.click(screen.getByRole('menuitemradio', { name: /Available/ }));
    expect(screen.getByRole('button', { name: /Agent state: Available/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Agent state: Available/ }));
    await userEvent.click(screen.getByRole('menuitemradio', { name: /Break/ }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Prayer' }));
    expect(screen.getByRole('button', { name: /Agent state: Break/ })).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem('kasuwa.agentState.acme') ?? '{}')).toMatchObject({ state: 'break', reason: 'prayer' });
  });
});

describe('recent entries', () => {
  it('keeps the latest five, newest first, without duplicates', () => {
    for (const n of [1, 2, 3, 4, 5, 6, 3]) pushRecent('acme', { key: `k${n}`, label: `L${n}`, kind: 'Page', href: `/${n}` });
    expect(getRecent('acme').map((e) => e.key)).toEqual(['k3', 'k6', 'k5', 'k4', 'k2']);
  });
});
