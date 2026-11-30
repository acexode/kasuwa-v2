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

describe('command menu states', () => {
  it('shows the narrowing hints and a Suggested section when empty', async () => {
    const off = registerCommand({ id: 'cm.sugg', label: 'Do a suggested thing', scope: 'global', run: () => undefined });
    renderApp(<CommandMenu />);
    act(() => openCommandMenu());
    await screen.findByRole('combobox', { name: 'Command menu' });
    expect(screen.getByText('Narrow with')).toBeInTheDocument();
    expect(screen.getByText('Suggested')).toBeInTheDocument();
    off();
  });

  it('puts Ask AI last for a question, preselected, and hands it to the assistant', async () => {
    registerSidePanelPage({ id: 'ai.chat', title: 'Ask AI', load: async () => ({ default: () => null }) });
    const off = registerCommand({ id: 'cm.q', label: 'Which thing', scope: 'global', run: () => undefined });
    renderApp(<><CommandMenu /><SidePanelHost /></>);
    act(() => openCommandMenu());
    await userEvent.type(await screen.findByRole('combobox'), 'which deals close this month?');
    const options = screen.getAllByRole('option');
    const ask = options[options.length - 1]!;
    expect(ask).toHaveTextContent('Ask Kasuwa AI');
    expect(ask).toHaveAttribute('aria-selected', 'true');
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Ask AI' })).toBeInTheDocument());
    off();
  });

  it('narrows to commands with the ">" prefix and shows a mode chip', async () => {
    const a = registerCommand({ id: 'cm.pref', label: 'Open pipeline', scope: 'global', run: () => undefined });
    const b = registerCommand({ id: 'nav.fake', label: 'Open Fake page', scope: 'global', run: () => undefined });
    renderApp(<CommandMenu />);
    act(() => openCommandMenu());
    await userEvent.type(await screen.findByRole('combobox'), '>open');
    expect(screen.getByText('Commands', { selector: 'span' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /Open pipeline/ })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /Open Fake page/ })).not.toBeInTheDocument();
    a();
    b();
  });

  it('picks a nested row with its number key', async () => {
    const pick = vi.fn();
    const off = registerCommand({
      id: 'cm.stage', label: 'Change stage…', scope: 'global',
      run: () => ({ id: 's', title: 'Change stage', commands: [
        { id: 'cm.s1', label: 'Discovery', scope: 'global', run: () => undefined },
        { id: 'cm.s2', label: 'Proposal', scope: 'global', run: pick },
      ] }),
    });
    renderApp(<CommandMenu />);
    act(() => openCommandMenu());
    await userEvent.type(await screen.findByRole('combobox'), 'change stage');
    await userEvent.keyboard('{Enter}');
    await screen.findByRole('option', { name: /Proposal/ });
    await userEvent.keyboard('2');
    expect(pick).toHaveBeenCalled();
    off();
  });

  it('restores the last query when reopened within ten seconds', async () => {
    renderApp(<CommandMenu />);
    act(() => openCommandMenu());
    await userEvent.type(await screen.findByRole('combobox'), 'zzz');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('combobox')).not.toBeInTheDocument());
    act(() => openCommandMenu());
    expect(await screen.findByRole('combobox')).toHaveValue('zzz');
  });
});

describe('shortcuts overlay', () => {
  it('filters shortcuts', async () => {
    const a = registerCommand({ id: 'ov.a', label: 'Alpha thing', scope: 'global', shortcut: 'g a', run: () => undefined });
    const b = registerCommand({ id: 'ov.b', label: 'Beta thing', scope: 'global', shortcut: 'g b', run: () => undefined });
    renderApp(<HelpOverlay />);
    act(() => setHelpOpen(true));
    await userEvent.type(await screen.findByRole('textbox', { name: 'Filter shortcuts' }), 'beta');
    expect(screen.getByText('Beta thing')).toBeInTheDocument();
    expect(screen.queryByText('Alpha thing')).not.toBeInTheDocument();
    a();
    b();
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
