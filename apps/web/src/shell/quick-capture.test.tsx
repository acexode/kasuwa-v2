import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { router } from '@/test/navigation-mock';
import { renderApp } from '@/test/render';
import { QuickCapture, showsQuickCapture } from './quick-capture';
import { openSidePanel } from './registry/side-panels';

const nav = { path: '/acme' };
vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => nav.path, useParams: () => ({}) };
});
const line = { visible: false };
vi.mock('@/features/offline/status-line', () => ({ useOfflineLine: () => ({ visible: line.visible }) }));
vi.mock('./registry/side-panels', () => ({ openSidePanel: vi.fn() }));

beforeEach(() => {
  nav.path = '/acme';
  line.visible = false;
  router.push.mockClear();
  vi.mocked(openSidePanel).mockClear();
});

describe('showsQuickCapture', () => {
  it('shows on Today, My work and record lists only', () => {
    expect(showsQuickCapture('/acme', 'acme')).toBe(true);
    expect(showsQuickCapture('/acme/', 'acme')).toBe(true);
    expect(showsQuickCapture('/acme/tasks', 'acme')).toBe(true);
    expect(showsQuickCapture('/acme/objects/lead', 'acme')).toBe(true);
    expect(showsQuickCapture('/acme/objects/lead/123', 'acme')).toBe(false);
    expect(showsQuickCapture('/acme/inbox', 'acme')).toBe(false);
    expect(showsQuickCapture('/acme/settings/profile', 'acme')).toBe(false);
  });
});

describe('QuickCapture', () => {
  it('renders nothing on a page that does not take it', () => {
    nav.path = '/acme/inbox';
    renderApp(<QuickCapture tenant="acme" />);
    expect(screen.queryByRole('button', { name: 'Quick capture' })).toBeNull();
  });

  it('opens a sheet with the three captures and closes it again', async () => {
    renderApp(<QuickCapture tenant="acme" />);
    const plus = screen.getByRole('button', { name: 'Quick capture' });
    expect(plus.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('dialog')).toBeNull();
    await userEvent.click(plus);
    const sheet = screen.getByRole('dialog', { name: 'Add' });
    expect(plus.getAttribute('aria-expanded')).toBe('true');
    for (const name of [/New lead/, /New contact/, /Log visit/]) expect(screen.getByRole('button', { name })).toBeTruthy();
    expect(document.activeElement).toBe(sheet);
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('closes on Escape', async () => {
    renderApp(<QuickCapture tenant="acme" />);
    await userEvent.click(screen.getByRole('button', { name: 'Quick capture' }));
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('opens the create panel for a lead or a contact and closes the sheet', async () => {
    renderApp(<QuickCapture tenant="acme" />);
    await userEvent.click(screen.getByRole('button', { name: 'Quick capture' }));
    await userEvent.click(screen.getByRole('button', { name: /New lead/ }));
    expect(openSidePanel).toHaveBeenLastCalledWith('actions.create', { object: 'lead' });
    expect(screen.queryByRole('dialog')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Quick capture' }));
    await userEvent.click(screen.getByRole('button', { name: /New contact/ }));
    expect(openSidePanel).toHaveBeenLastCalledWith('actions.create', { object: 'person' });
  });

  it('logs a visit by going to the map', async () => {
    renderApp(<QuickCapture tenant="acme" />);
    await userEvent.click(screen.getByRole('button', { name: 'Quick capture' }));
    await userEvent.click(screen.getByRole('button', { name: /Log visit/ }));
    expect(router.push).toHaveBeenCalledWith('/acme/map');
  });

  it('sits higher when the offline status line is showing', () => {
    renderApp(<QuickCapture tenant="acme" />);
    const low = screen.getByRole('button', { name: 'Quick capture' }).className;
    expect(low).toContain('bottom-[calc(96px');
    line.visible = true;
    renderApp(<QuickCapture tenant="acme" />);
    const raised = screen.getAllByRole('button', { name: 'Quick capture' }).at(-1)!.className;
    expect(raised).toContain('bottom-[calc(126px');
  });
});
