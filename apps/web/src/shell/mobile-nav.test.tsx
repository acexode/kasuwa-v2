import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderApp } from '@/test/render';
import { MobileNav } from './mobile-nav';
import type { NavItem } from './registry/nav';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/acme', useParams: () => ({}) };
});
vi.mock('./quick-capture', () => ({ QuickCapture: () => null }));
vi.mock('@/features/offline/status-line', () => ({ OfflineStatusLine: () => null, useOfflineLine: () => ({ visible: false }) }));
vi.mock('./user-menu', () => ({ useAccountItems: () => [] }));

vi.mock('./sidebar', async (orig) => {
  const real = await orig<typeof import('./sidebar')>();
  const mk = (id: string, label: string): NavItem => ({ id, label, icon: 'home', section: 'main', href: (t) => `/${t}/${id}` });
  return {
    ...real,
    useRailModel: () => ({
      pinned: [mk('home', 'Today'), mk('inbox', 'Conversations'), mk('my-work', 'My work')],
      favourites: [mk('pipeline', 'Pipeline')],
      hubs: [
        { id: 'sales', label: 'Sales', items: [mk('leads', 'Leads'), mk('accounts', 'Accounts')] },
        { id: 'service', label: 'Service', items: [mk('tickets', 'Tickets')] },
        { id: 'automation', label: 'Automation', items: [] },
      ],
      bottom: [mk('settings', 'Settings')],
    }),
  };
});

const open = async () => {
  renderApp(<MobileNav tenant="acme" />);
  await userEvent.click(screen.getByRole('button', { name: 'More' }));
  return screen.getByRole('dialog', { name: 'More' });
};

describe('MobileNav More sheet', () => {
  it('lists favourites and hubs that have pages, hiding empty hubs', async () => {
    const sheet = await open();
    expect(within(sheet).getByRole('region', { name: 'Favourites' })).toBeTruthy();
    const hubs = within(sheet).getByRole('region', { name: 'Hubs' });
    expect(within(hubs).getByRole('button', { name: /Sales/ }).textContent).toContain('Leads · Accounts');
    expect(within(hubs).getByRole('button', { name: /Service/ })).toBeTruthy();
    expect(within(hubs).queryByRole('button', { name: /Automation/ })).toBeNull();
  });

  it('drills into a hub, shows its pages with a back button, and returns to the top level', async () => {
    const sheet = await open();
    await userEvent.click(within(sheet).getByRole('button', { name: /Sales/ }));
    expect(within(sheet).getAllByRole('heading', { level: 2, name: 'Sales' }).length).toBeGreaterThan(0);
    expect(within(sheet).getByRole('link', { name: /Leads/ }).getAttribute('href')).toBe('/acme/leads');
    expect(within(sheet).getByRole('link', { name: /Accounts/ })).toBeTruthy();
    expect(within(sheet).queryByRole('link', { name: /Tickets/ })).toBeNull();
    await userEvent.click(within(sheet).getByRole('button', { name: 'Back to More' }));
    expect(within(sheet).getAllByRole('heading', { level: 2, name: 'More' }).length).toBeGreaterThan(0);
    expect(within(sheet).getByRole('region', { name: 'Hubs' })).toBeTruthy();
    expect(within(sheet).queryByRole('button', { name: 'Back to More' })).toBeNull();
  });

  it('searches every page across hubs, favourites and settings, without duplicates', async () => {
    const sheet = await open();
    const box = within(sheet).getByRole('searchbox', { name: 'Find a page' });
    await userEvent.type(box, 'tick');
    const hits = within(sheet).getByRole('region', { name: 'Search' });
    expect(within(hits).getAllByRole('link')).toHaveLength(1);
    expect(within(hits).getByRole('link', { name: /Tickets/ })).toBeTruthy();
    expect(within(sheet).queryByRole('region', { name: 'Hubs' })).toBeNull();

    await userEvent.clear(box);
    await userEvent.type(box, 'e');
    const names = within(within(sheet).getByRole('region', { name: 'Search' })).getAllByRole('link').map((l) => l.textContent);
    expect(names.some((n) => n?.includes('Settings'))).toBe(true);
    expect(names.some((n) => n?.includes('Pipeline'))).toBe(true);
    expect(new Set(names).size).toBe(names.length);
  });

  it('search wins over an open hub and hides the back button', async () => {
    const sheet = await open();
    await userEvent.click(within(sheet).getByRole('button', { name: /Service/ }));
    expect(within(sheet).getByRole('button', { name: 'Back to More' })).toBeTruthy();
    await userEvent.type(within(sheet).getByRole('searchbox', { name: 'Find a page' }), 'lead');
    expect(within(sheet).queryByRole('button', { name: 'Back to More' })).toBeNull();
    expect(within(sheet).getByRole('link', { name: /Leads/ })).toBeTruthy();
  });

  it('closes with the close button or Escape and reopens at the top level', async () => {
    const sheet = await open();
    await userEvent.click(within(sheet).getByRole('button', { name: /Sales/ }));
    await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog', { name: 'More' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'More' }));
    expect(screen.getAllByRole('heading', { level: 2, name: 'More' }).length).toBeGreaterThan(0);
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'More' })).toBeNull();
  });
});

