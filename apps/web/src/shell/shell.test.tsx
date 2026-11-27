import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { router } from '@/test/navigation-mock';
import { renderApp } from '@/test/render';
import { server } from '@/test/msw';
import { CommandMenu } from './command-menu';
import { openCommandMenu, setCommandMenuOpen, setHelpOpen } from './command-menu-state';
import { HelpOverlay } from './help-overlay';
import { registerCommand, registerSearchProvider, useCommandScope } from './registry/commands';
import { closeSidePanel, openSidePanel, registerSidePanelPage } from './registry/side-panels';
import { SidePanelHost } from './side-panel-host';
import { ShortcutHost, useShortcut } from './shortcuts';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/', useParams: () => ({}) };
});

beforeEach(() => {
  router.push.mockClear();
  server.use(http.post('/api/v1/auth/refresh', () => new HttpResponse(null, { status: 401 })));
});
afterEach(() => {
  act(() => {
    setCommandMenuOpen(false);
    setHelpOpen(false);
    closeSidePanel();
  });
});

describe('command menu', () => {
  it('opens, fuzzy-searches, and runs a command', async () => {
    const run = vi.fn();
    const off = registerCommand({ id: 'cm.create', label: 'Create person', scope: 'global', keywords: ['new'], run });
    renderApp(<CommandMenu />);
    act(() => openCommandMenu());
    const input = await screen.findByRole('combobox', { name: 'Command menu' });
    await userEvent.type(input, 'crt prsn');
    expect(screen.getByRole('option', { name: /Create person/ })).toBeInTheDocument();
    await userEvent.keyboard('{Enter}');
    expect(run).toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole('combobox')).not.toBeInTheDocument());
    off();
  });

  it('matches on keywords', async () => {
    const off = registerCommand({ id: 'cm.kw', label: 'Open pipeline', scope: 'global', keywords: ['deals'], run: () => undefined });
    renderApp(<CommandMenu />);
    act(() => openCommandMenu());
    await userEvent.type(await screen.findByRole('combobox'), 'deals');
    expect(screen.getByRole('option', { name: /Open pipeline/ })).toBeInTheDocument();
    off();
  });

  it('supports nested pages with Backspace to go back', async () => {
    const off = registerCommand({
      id: 'cm.nest', label: 'Assign to...', scope: 'global',
      run: () => ({ id: 'p', title: 'Assign', commands: [{ id: 'cm.nest.ada', label: 'Ada', scope: 'global', run: () => undefined }] }),
    });
    renderApp(<CommandMenu />);
    act(() => openCommandMenu());
    await userEvent.type(await screen.findByRole('combobox'), 'assign');
    await userEvent.keyboard('{Enter}');
    expect(await screen.findByRole('option', { name: /Ada/ })).toBeInTheDocument();
    expect(screen.getByText('Assign', { selector: 'span' })).toBeInTheDocument();
    await userEvent.keyboard('{Backspace}');
    expect(screen.queryByRole('option', { name: /Ada/ })).not.toBeInTheDocument();
    off();
  });

  it('only lists record-scoped commands while the scope is active', async () => {
    const off = registerCommand({ id: 'cm.rec', label: 'Archive record', scope: 'record', run: () => undefined });
    function Page() { useCommandScope('record'); return null; }
    const { unmount } = renderApp(<><CommandMenu /></>);
    act(() => openCommandMenu());
    await userEvent.type(await screen.findByRole('combobox'), 'archive');
    expect(screen.queryByRole('option', { name: /Archive record/ })).not.toBeInTheDocument();
    unmount();
    renderApp(<><CommandMenu /><Page /></>);
    act(() => openCommandMenu());
    await userEvent.type(await screen.findByRole('combobox'), 'archive');
    expect(await screen.findByRole('option', { name: /Archive record/ })).toBeInTheDocument();
    off();
  });

  it('shows results from a registered search provider', async () => {
    const off = registerSearchProvider({
      id: 'records', label: 'Records',
      search: async (q) => [{ id: '1', label: `Ada match for ${q}`, href: '/acme/objects/person/1' }],
    });
    renderApp(<CommandMenu />);
    act(() => openCommandMenu());
    await userEvent.type(await screen.findByRole('combobox'), 'ada');
    const hit = await screen.findByRole('option', { name: /Ada match for ada/ });
    await userEvent.click(hit);
    expect(router.push).toHaveBeenCalledWith('/acme/objects/person/1');
    off();
  });
});

describe('shortcuts', () => {
  it('fires hook shortcuts, ignores typing in inputs, supports sequences', async () => {
    const single = vi.fn();
    const seq = vi.fn();
    function C() {
      useShortcut('n', single, { description: 'new' });
      useShortcut('g p', seq, { description: 'go people' });
      return <input aria-label="field" />;
    }
    renderApp(<><ShortcutHost /><C /></>);
    await userEvent.keyboard('n');
    expect(single).toHaveBeenCalledTimes(1);
    await userEvent.keyboard('gp');
    expect(seq).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByLabelText('field'));
    await userEvent.keyboard('n');
    expect(single).toHaveBeenCalledTimes(1);
  });

  it('runs a command from its shortcut via the command menu host', async () => {
    const run = vi.fn();
    const off = registerCommand({ id: 'sc.run', label: 'Run me', scope: 'global', shortcut: 'mod+shift+u', run });
    renderApp(<><ShortcutHost /><CommandMenu /></>);
    await userEvent.keyboard('{Control>}{Shift>}u{/Shift}{/Control}');
    await waitFor(() => expect(run).toHaveBeenCalled());
    off();
  });

  it('help overlay groups shortcuts by scope', async () => {
    const off = registerCommand({ id: 'sc.help', label: 'Do thing', scope: 'global', shortcut: 'g t', run: () => undefined });
    renderApp(<HelpOverlay />);
    act(() => setHelpOpen(true));
    expect((await screen.findAllByText('Keyboard shortcuts')).length).toBeGreaterThan(0);
    expect(screen.getByText('Everywhere')).toBeInTheDocument();
    expect(screen.getByText('Do thing')).toBeInTheDocument();
    off();
  });
});

describe('side panel host', () => {
  it('lazy-loads a registered page, supports back, and closes', async () => {
    registerSidePanelPage<{ n: number }>({
      id: 'sp.test', title: (p) => `Page ${p.n}`,
      load: async () => ({ default: ({ n }) => <div>Body {n}</div> }),
      fullPage: (p, t) => `/${t}/p/${p.n}`,
    });
    renderApp(<SidePanelHost />);
    act(() => openSidePanel('sp.test', { n: 1 }));
    expect(await screen.findByText('Body 1')).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Page 1' })).toBeInTheDocument();
    act(() => openSidePanel('sp.test', { n: 2 }));
    expect(await screen.findByText('Body 2')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(await screen.findByText('Body 1')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });
});
