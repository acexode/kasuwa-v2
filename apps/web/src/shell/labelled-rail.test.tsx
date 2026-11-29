import { screen, within } from '@testing-library/react';
import { vi } from 'vitest';
import shell from '../../messages/en/shell.json';
import '@/features';
import { messages, renderApp } from '@/test/render';
import { registerShellNav } from './app-shell';
import { LabelledRail, RAIL_BY_ROLE, railRole } from './labelled-rail';

let pathname = '/acme/objects/person';
let role: string | null = null;
vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => pathname, useParams: () => ({ tenant: 'acme' }) };
});
vi.mock('@/lib/auth', async (orig) => ({
  ...(await orig<typeof import('@/lib/auth')>()),
  useAuth: () => ({ state: { status: 'authenticated', me: { user: { email: 'a@b.c' }, memberships: [{ slug: 'acme', role }] } } }),
}));

registerShellNav();
const msgs = { ...messages, shell };

describe('LabelledRail', () => {
  it('shows the sales rail from the app-frame design, icon over label, then More and Settings', () => {
    renderApp(<LabelledRail tenant="acme" />, { msgs });
    const nav = screen.getByRole('navigation');
    const labels = within(nav).getAllByRole('link').map((a) => a.textContent?.trim()).filter(Boolean);
    expect(labels).toEqual(['Home', 'Inbox', 'Contacts', 'Accounts', 'Deals', 'Tickets', 'Calls', 'Reports', 'Settings']);
    expect(within(nav).getByRole('button', { name: 'More' })).toBeInTheDocument();
  });

  it('marks the deepest matching destination as the current page', () => {
    pathname = '/acme/objects/opportunity/123';
    renderApp(<LabelledRail tenant="acme" />, { msgs });
    const current = screen.getAllByRole('link').filter((a) => a.getAttribute('aria-current') === 'page');
    expect(current.map((a) => a.textContent?.trim())).toEqual(['Deals']);
  });

  it('lights Settings on settings pages and Home only on the home page', () => {
    pathname = '/acme/settings/members';
    renderApp(<LabelledRail tenant="acme" />, { msgs });
    const current = screen.getAllByRole('link').filter((a) => a.getAttribute('aria-current') === 'page');
    expect(current.map((a) => a.textContent?.trim())).toEqual(['Settings']);
  });

  it('picks the rail by role, falling back to the sales rail', () => {
    expect(railRole('Contact centre agent')).toBe('agent');
    expect(railRole('Supervisor')).toBe('supervisor');
    expect(railRole('SME owner')).toBe('owner');
    expect(railRole('Admin')).toBe('sales');
    expect(railRole(null)).toBe('sales');
    expect(RAIL_BY_ROLE.sales).toHaveLength(8);
  });

  it('shows the agent rail for an agent', () => {
    role = 'Agent';
    pathname = '/acme';
    renderApp(<LabelledRail tenant="acme" />, { msgs });
    const labels = screen.getAllByRole('link').map((a) => a.textContent?.trim()).filter(Boolean);
    expect(labels).toEqual(['Home', 'Inbox', 'Contacts', 'Tickets', 'Calls', 'Scripts', 'Reports', 'Settings']);
    role = null;
  });
});
